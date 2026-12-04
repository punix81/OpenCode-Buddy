// Read-only installation doctor. It never opens the serial port, never starts a
// bridge, never writes a configuration and never contacts the network.
//
//   node dist/cli/doctor.js
//   node dist/cli/doctor.js --config /path/to/config.json
//   node dist/cli/doctor.js --json
//
// Exit code 0 means the core checks passed. A missing device or OpenCode CLI is
// a warning, because the Buddy is optional and OpenCode must keep working
// without it. A configuration error or an unsupported Node version is a failure.

import { accessSync, constants, statSync } from 'node:fs';
import { existsSync } from 'node:fs';
import { platform as nodePlatform, release } from 'node:os';
import { spawnSync } from 'node:child_process';

import { ConfigError, defaultConfigFile, loadConfig, type BridgeConfig } from '../config.js';
import { DeviceDiscovery, type DeviceCandidate } from '../device/discovery.js';
import { describeCandidates, resolvePermissionPorts } from './doctor-device.js';
import { pidIsAlive, readLockOwner } from '../ipc/lock.js';
import { ipcPaths } from '../ipc/paths.js';

type Status = 'ok' | 'warn' | 'fail';

interface Check {
  name: string;
  status: Status;
  detail: string;
}

interface Options {
  json: boolean;
  config?: string;
}

function parseOptions(argv: string[]): Options {
  const options: Options = { json: false };
  for (let index = 0; index < argv.length; ++index) {
    if (argv[index] === '--json') options.json = true;
    else if (argv[index] === '--config' && argv[index + 1] !== undefined) {
      options.config = argv[++index];
    } else if (argv[index] === '--help' || argv[index] === '-h') {
      console.log('Usage: doctor [--config FILE] [--json]\nRead-only: no port is opened and nothing is written.');
      process.exit(0);
    }
  }
  return options;
}

function majorVersion(version: string): number {
  const major = Number.parseInt(version.replace(/^v/, '').split('.')[0] ?? '', 10);
  return Number.isFinite(major) ? major : 0;
}

function checkNode(): Check {
  const major = majorVersion(process.version);
  if (major < 22) {
    return { name: 'node', status: 'fail', detail: `${process.version} on ${nodePlatform()} ${release()}; OpenCode Buddy requires Node.js 22+` };
  }
  return { name: 'node', status: 'ok', detail: `${process.version} on ${nodePlatform()} ${release()}` };
}

function homeMask(path: string): string {
  const home = process.env.HOME ?? '';
  return home !== '' && path.startsWith(home) ? `~${path.slice(home.length)}` : path;
}

function checkConfig(file: string | undefined): { check: Check; config?: BridgeConfig } {
  try {
    const config = loadConfig(file);
    const source = file ?? defaultConfigFile();
    const summary = [
      `source=${homeMask(source)}`,
      `autoDetect=${config.autoDetect}`,
      `port=${config.port ?? 'auto'}`,
      `deviceSerial=${config.deviceSerial ? 'set' : 'auto'}`,
      `language=${config.language ?? 'device'}`,
      `quietMode=${config.quietMode === null ? 'device' : config.quietMode}`,
      `diagnostics=${config.diagnostics}`,
    ];
    return { check: { name: 'config', status: 'ok', detail: `${homeMask(source)} ${summary.join(' ')}` }, config };
  } catch (error) {
    const message = error instanceof ConfigError ? error.message : (error as Error).message;
    return { check: { name: 'config', status: 'fail', detail: `${homeMask(file ?? defaultConfigFile())}: ${message}` } };
  }
}

function checkOpenCode(): Check {
  const command = nodePlatform() === 'win32' ? 'opencode.cmd' : 'opencode';
  const result = spawnSync(command, ['--version'], {
    encoding: 'utf8',
    timeout: 5000,
    shell: nodePlatform() === 'win32',
    windowsHide: true,
  });
  if (result.error !== undefined || result.status !== 0) {
    return { name: 'opencode', status: 'warn', detail: 'OpenCode CLI not found in PATH; install OpenCode v2 or start the bridge from an OpenCode-equipped shell' };
  }
  const version = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim().split('\n')[0] ?? '';
  return { name: 'opencode', status: 'ok', detail: `OpenCode ${version}` };
}

function checkIpc(): Check {
  const paths = ipcPaths();
  const owner = readLockOwner(paths.lockFile);
  const running = owner !== null && pidIsAlive(owner);
  let mode = '';
  if (paths.platform === 'unix') {
    try {
      mode = ` mode=${(statSync(paths.dir).mode & 0o777).toString(8)}`;
    } catch {
      mode = ' mode=(absent)';
    }
  }
  if (running) {
    return { name: 'ipc', status: 'warn', detail: `${paths.dir}${mode}; a bridge is running (pid ${owner}); the doctor did not open the port` };
  }
  return { name: 'ipc', status: 'ok', detail: `${paths.dir}${mode}; no live bridge lock` };
}

function checkDevice(
  candidates: readonly DeviceCandidate[] | null,
  config: BridgeConfig | undefined,
  enumerationError: Error | undefined,
): Check {
  if (enumerationError !== undefined) {
    return { name: 'device', status: 'warn', detail: `serial enumeration failed: ${enumerationError.message}` };
  }
  const list = candidates ?? [];
  if (list.length === 0) {
    return { name: 'device', status: 'warn', detail: 'no Espressif 303a:1001 device found; check the USB data cable and the board power' };
  }
  // Serials are never printed: diagnostics are meant to be shared.
  return { name: 'device', status: 'ok', detail: describeCandidates(list, config) };
}

function checkUsbPermissions(
  config: BridgeConfig | undefined,
  candidates: readonly DeviceCandidate[] | null,
  enumerationError: Error | undefined,
): Check {
  if (nodePlatform() !== 'linux') {
    return { name: 'usb-permissions', status: 'ok', detail: 'not applicable on this platform' };
  }
  if (enumerationError !== undefined) {
    return { name: 'usb-permissions', status: 'warn', detail: `serial enumeration failed: ${enumerationError.message}` };
  }
  const list = candidates ?? [];
  const resolved = resolvePermissionPorts(
    config === undefined ? undefined : { port: config.port, deviceSerial: config.deviceSerial },
    list,
  );
  if (resolved.selection === 'configured-serial-no-match') {
    return { name: 'usb-permissions', status: 'warn', detail: 'no device with the configured serial was found (the serial is not printed); check the cable and the deviceSerial value' };
  }
  if (resolved.ports.length === 0) {
    return { name: 'usb-permissions', status: 'warn', detail: 'no device to check; if the board is connected, check lsusb and the cable' };
  }
  const accessible: string[] = [];
  const denied: string[] = [];
  const missing: string[] = [];
  for (const port of resolved.ports) {
    if (!existsSync(port)) {
      missing.push(port);
      continue;
    }
    try {
      accessSync(port, constants.R_OK | constants.W_OK);
      accessible.push(port);
    } catch {
      denied.push(port);
    }
  }
  if (denied.length === 0 && missing.length === 0) {
    return { name: 'usb-permissions', status: 'ok', detail: `${accessible.length}/${resolved.ports.length} port(s) readable and writable (${resolved.selection})` };
  }
  const detail: string[] = [];
  if (accessible.length > 0) detail.push(`${accessible.length} ok`);
  if (missing.length > 0) detail.push(`absent: ${missing.join(', ')}`);
  if (denied.length > 0) {
    let inGroup = false;
    if (typeof process.getuid === 'function' && process.getuid() === 0) {
      inGroup = true;
    } else {
      try {
        const gid = statSync(denied[0]!).gid;
        const groups = typeof process.getgroups === 'function' ? process.getgroups() : [];
        inGroup = groups.includes(gid);
      } catch {
        inGroup = false;
      }
    }
    detail.push(inGroup
      ? `${denied.length} not accessible despite group membership; check the device node permissions (udev)`
      : `${denied.length} not accessible: add the user to the serial group (e.g. dialout), then log out and back in`);
  }
  return { name: 'usb-permissions', status: 'warn', detail: `${detail.join('; ')} (${resolved.selection})` };
}

function report(checks: Check[], json: boolean): void {
  const failed = checks.some((check) => check.status === 'fail');
  if (json) {
    console.log(JSON.stringify({ ok: !failed, checks }, null, 2));
  } else {
    for (const check of checks) {
      console.log(`${check.status.toUpperCase().padEnd(4)} ${check.name.padEnd(16)} ${check.detail}`);
    }
    console.log('');
    console.log(failed
      ? 'Doctor found a blocking problem. Fix the FAIL line before installing.'
      : 'Core checks passed. Warnings are optional-integration notes, not installation failures.');
    console.log('Nothing was opened, started, written or sent over the network.');
  }
  process.exitCode = failed ? 1 : 0;
}

const options = parseOptions(process.argv.slice(2));
const configResult = checkConfig(options.config);
// Enumerate the Espressif devices once (read-only) and share the result with
// both device checks. Enumeration never opens a port.
let deviceCandidates: DeviceCandidate[] | null = null;
let deviceEnumerationError: Error | undefined;
try {
  deviceCandidates = await new DeviceDiscovery().list();
} catch (error) {
  deviceEnumerationError = error as Error;
}
const checks: Check[] = [
  checkNode(),
  configResult.check,
  checkOpenCode(),
  checkIpc(),
  checkDevice(deviceCandidates, configResult.config, deviceEnumerationError),
  checkUsbPermissions(configResult.config, deviceCandidates, deviceEnumerationError),
];
report(checks, options.json);
