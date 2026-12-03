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
import { platform as nodePlatform, release } from 'node:os';
import { spawnSync } from 'node:child_process';

import { ConfigError, defaultConfigFile, loadConfig, type BridgeConfig } from '../config.js';
import { DeviceDiscovery } from '../device/discovery.js';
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

function checkConfig(file: string | undefined): { check: Check; config?: BridgeConfig } {
  try {
    const config = loadConfig(file);
    const source = file ?? defaultConfigFile();
    const summary = [
      `source=${config.source}`,
      `autoDetect=${config.autoDetect}`,
      `port=${config.port ?? 'auto'}`,
      `deviceSerial=${config.deviceSerial ?? 'auto'}`,
      `language=${config.language ?? 'device'}`,
      `quietMode=${config.quietMode === null ? 'device' : config.quietMode}`,
      `diagnostics=${config.diagnostics}`,
    ];
    return { check: { name: 'config', status: 'ok', detail: `${source} ${summary.join(' ')}` }, config };
  } catch (error) {
    const message = error instanceof ConfigError ? error.message : (error as Error).message;
    return { check: { name: 'config', status: 'fail', detail: `${file ?? defaultConfigFile()}: ${message}` } };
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

async function checkDevice(): Promise<Check> {
  try {
    const candidates = await new DeviceDiscovery().list();
    if (candidates.length === 0) {
      return { name: 'device', status: 'warn', detail: 'no Espressif 303a:1001 device found; check the USB data cable and the board power' };
    }
    const detail = candidates.map((candidate) => `${candidate.serialNumber ?? 'no-serial'} @ ${candidate.path}`).join(', ');
    return { name: 'device', status: 'ok', detail };
  } catch (error) {
    return { name: 'device', status: 'warn', detail: `serial enumeration failed: ${(error as Error).message}` };
  }
}

function checkUsbPermissions(): Check {
  if (nodePlatform() !== 'linux') {
    return { name: 'usb-permissions', status: 'ok', detail: 'not applicable on this platform' };
  }
  const port = '/dev/ttyACM0';
  try {
    accessSync(port, constants.R_OK | constants.W_OK);
    return { name: 'usb-permissions', status: 'ok', detail: `${port} is readable and writable` };
  } catch {
    let groups: number[] = [];
    if (typeof process.getgroups === 'function') groups = process.getgroups();
    let gid = -1;
    try {
      gid = statSync(port).gid;
    } catch {
      return { name: 'usb-permissions', status: 'warn', detail: '/dev/ttyACM0 is absent; if the board is connected, check lsusb and the cable' };
    }
    if (typeof process.getuid === 'function' && process.getuid() === 0) {
      return { name: 'usb-permissions', status: 'ok', detail: 'running as root' };
    }
    const inGroup = groups.includes(gid);
    return {
      name: 'usb-permissions',
      status: 'warn',
      detail: inGroup
        ? '/dev/ttyACM0 exists but is not accessible; check its permissions'
        : 'the user is probably not in the serial group; run: sudo usermod -aG dialout $USER, then log out and back in',
    };
  }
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
const checks: Check[] = [
  checkNode(),
  configResult.check,
  checkOpenCode(),
  checkIpc(),
  await checkDevice(),
  checkUsbPermissions(),
];
report(checks, options.json);
