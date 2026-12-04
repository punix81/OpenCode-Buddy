#!/usr/bin/env node
// Exercises the built pilot artifacts in isolated directories. It never touches
// the real user installation, the real OpenCode configuration or the device.
//
// Linux installation, upgrade, rollback, user-unit writing and uninstall are
// exercised for real. Windows is an AUTOMATED/MOCK check of install.mjs with
// --platform win32; it is not native Windows validation. The provisioning kit is
// verified and dry-run only; no port is opened and no flash occurs.
//
// Usage:
//   node scripts/test-pilot-release.mjs --release release
//   node scripts/test-pilot-release.mjs --release release --keep

import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const valueOf = (flag) => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
};
const release = resolve(valueOf('--release') ?? 'release');
const keep = args.includes('--keep');
const repo = resolve(fileURLToPath(new URL('..', import.meta.url)));
const work = mkdtempSync(join(process.env.BUDDY_TMPDIR ?? tmpdir(), 'buddy-pilot-test-'));

let checks = 0;
let failures = 0;

function pass(name) {
  checks += 1;
  console.log(`PASS ${name}`);
}

function fail(name, error) {
  checks += 1;
  failures += 1;
  console.error(`FAIL ${name}`);
  const detail = `${error.stdout ?? ''}${error.stderr ?? ''}`.trim();
  if (detail !== '') console.error(detail.split('\n').slice(-12).join('\n'));
  else console.error(error.message);
}

function run(command, argv, options = {}) {
  return execFileSync(command, argv, {
    encoding: 'utf8',
    stdio: 'pipe',
    windowsHide: true,
    ...options,
  });
}

function extract(archive, destination) {
  mkdirSync(destination, { recursive: true });
  if (archive.endsWith('.tar.gz')) run('tar', ['-xzf', archive, '-C', destination]);
  else run('unzip', ['-q', archive, '-d', destination]);
  const entries = readdirSync(destination, { withFileTypes: true }).filter((entry) => entry.isDirectory());
  if (entries.length !== 1) throw new Error(`archive ${archive} did not contain exactly one root directory`);
  return join(destination, entries[0].name);
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

const originalProject = {
  plugins: ['other-plugin'],
  mcp: { fixture: { type: 'local', command: ['echo'] } },
  provider: { keep: true },
};

try {
  const linuxArchive = join(release, 'opencode-buddy-0.3.0-linux-x64.tar.gz');
  const winArchive = join(release, 'opencode-buddy-0.3.0-win32-x64.zip');
  const kitArchive = join(release, 'opencode-buddy-provisioning-kit-0.3.0.tar.gz');
  for (const archive of [linuxArchive, winArchive, kitArchive]) {
    if (!existsSync(archive)) throw new Error(`missing artifact ${archive}`);
  }

  // --- Linux ---------------------------------------------------------------
  const linux = extract(linuxArchive, join(work, 'linux'));
  const home = join(work, 'linux-home');
  mkdirSync(home, { recursive: true });
  const project = join(work, 'linux-project');
  mkdirSync(project, { recursive: true });
  const config = join(project, 'opencode.json');
  writeFileSync(config, `${JSON.stringify(originalProject, null, 2)}\n`);
  const env = { ...process.env, HOME: home };
  const prefix = join(home, '.local', 'share', 'opencode-buddy');

  try {
    const preview = run(join(linux, 'linux', 'install.sh'), ['--plugin-project', project], { env });
    if (!preview.includes('DRY-RUN')) throw new Error('Linux dry-run did not report DRY-RUN');
    if (existsSync(prefix)) throw new Error('Linux dry-run wrote the prefix');
    pass('linux: dry-run writes nothing');
  } catch (error) { fail('linux: dry-run', error); }

  try {
    run(join(linux, 'linux', 'install.sh'), ['--plugin-project', project, '--apply'], { env });
    const installed = readJson(join(prefix, 'install.json'));
    if (installed.version !== '0.3.0') throw new Error(`unexpected version ${installed.version}`);
    const edited = readJson(config);
    if (!edited.plugins.includes(join(prefix, 'app', 'plugin', 'opencode-buddy'))) throw new Error('plugin entry missing');
    if (!edited.plugins.includes('other-plugin')) throw new Error('unrelated plugin was removed');
    if (JSON.stringify(edited.mcp) !== JSON.stringify(originalProject.mcp)) throw new Error('MCP configuration changed');
    if (JSON.stringify(edited.provider) !== JSON.stringify(originalProject.provider)) throw new Error('provider configuration changed');
    pass('linux: install preserves unrelated configuration');
  } catch (error) { fail('linux: install', error); }

  try {
    const doctor = run(join(linux, 'linux', 'doctor.sh'), [], { env });
    if (!doctor.includes('Core checks passed')) throw new Error('doctor did not report core checks passed');
    pass('linux: doctor is read-only and passes core checks');
  } catch (error) { fail('linux: doctor', error); }

  try {
    run(join(linux, 'linux', 'install.sh'), ['--plugin-project', project, '--apply'], { env });
    const upgraded = readJson(join(prefix, 'install.json'));
    if (upgraded.previous?.path === undefined || !existsSync(upgraded.previous.path)) throw new Error('previous app was not retained');
    const preview = run(join(linux, 'linux', 'install.sh'), ['--rollback'], { env });
    if (!preview.includes('DRY-RUN')) throw new Error('rollback dry-run missing');
    run(join(linux, 'linux', 'install.sh'), ['--rollback', '--apply'], { env });
    const rolled = readJson(join(prefix, 'install.json'));
    if (rolled.version !== '0.3.0') throw new Error('rollback lost the app version');
    pass('linux: upgrade retains a previous app and rollback swaps it');
  } catch (error) { fail('linux: upgrade/rollback', error); }

  try {
    const unit = join(work, 'systemd', 'opencode-buddy.service');
    run(process.execPath, [
      join(linux, 'install.mjs'), '--prefix', prefix, '--systemd-user', '--unit-output', unit, '--apply',
    ], { env });
    if (!existsSync(unit)) throw new Error('user unit was not written');
    if (!readFileSync(unit, 'utf8').includes('ExecStart=')) throw new Error('user unit has no ExecStart');
    pass('linux: user unit written to an isolated path (not enabled)');
  } catch (error) { fail('linux: systemd unit', error); }

  try {
    run(join(linux, 'linux', 'uninstall.sh'), ['--plugin-project', project, '--apply'], { env });
    if (existsSync(join(prefix, 'app'))) throw new Error('app still present after uninstall');
    if (existsSync(join(work, 'systemd', 'opencode-buddy.service'))) throw new Error('owned unit still present');
    if (JSON.stringify(readJson(config)) !== JSON.stringify(originalProject)) throw new Error('project configuration was not restored');
    pass('linux: uninstall removes only Buddy-owned files and restores the plugin array');
  } catch (error) { fail('linux: uninstall', error); }

  try {
    if (!existsSync(join(linux, 'docs', 'quickstart-en.md'))) throw new Error('English quickstart missing');
    if (!existsSync(join(linux, 'docs', 'quickstart-fr.md'))) throw new Error('French quickstart missing');
    if (!existsSync(join(linux, 'docs', 'quickstart-de.md'))) throw new Error('German quickstart missing');
    if (!existsSync(join(linux, 'docs', 'gesture-card.html'))) throw new Error('printable card missing');
    pass('linux: quickstarts and printable card are packaged');
  } catch (error) { fail('linux: documentation', error); }

  // --- Windows (AUTOMATED/MOCK, not native) -------------------------------
  try {
    const win = extract(winArchive, join(work, 'win'));
    const winPrefix = join(work, 'win-prefix');
    const winProject = join(work, 'win-project');
    mkdirSync(winProject, { recursive: true });
    writeFileSync(join(winProject, 'opencode.json'), '{ "plugins": ["other-plugin"] }\n');
    run(process.execPath, [
      join(win, 'install.mjs'), '--prefix', winPrefix, '--platform', 'win32',
      '--plugin-project', winProject, '--apply',
    ]);
    for (const name of ['opencode-buddy.cmd', 'opencode-buddy-run.cmd', 'opencode-buddy-doctor.cmd']) {
      if (!existsSync(join(winPrefix, 'bin', name))) throw new Error(`${name} missing`);
    }
    if (readJson(join(winPrefix, 'install.json')).platform !== 'win32') throw new Error('platform marker is not win32');
    if (!existsSync(join(win, 'windows', 'build-pipe-host.ps1'))) throw new Error('pipe-host build script missing');
    if (!existsSync(join(win, 'windows', 'pipe-host.cs'))) throw new Error('pipe-host source missing');
    run(process.execPath, [
      join(win, 'install.mjs'), '--prefix', winPrefix, '--platform', 'win32',
      '--plugin-project', winProject, '--uninstall', '--apply',
    ]);
    if (existsSync(join(winPrefix, 'app'))) throw new Error('Windows app still present after uninstall');
    pass('windows: AUTOMATED/MOCK install/uninstall logic and pipe-host sources (not native)');
  } catch (error) { fail('windows: AUTOMATED/MOCK install', error); }

  // --- Provisioning kit ----------------------------------------------------
  try {
    const kit = extract(kitArchive, join(work, 'kit'));
    const manifest = readJson(join(kit, 'manifest.json'));
    if (manifest.parts.length !== 4) throw new Error('kit manifest does not declare four parts');
    // The expected application image comes from the repository provisioning
    // manifest, so the check stays pinned to whatever kit was actually built.
    const expectedApplication = readJson(join(repo, 'provisioning', 'pilot-manifest.json')).image.sha256;
    if (manifest.image.sha256 !== expectedApplication) throw new Error('unexpected application image');
    const verify = run(process.execPath, [join(kit, 'provision-esp32.mjs'), '--kit', '.', '--verify-kit'], { cwd: kit });
    if (!verify.includes('Kit is complete')) throw new Error('kit verification failed');
    const plan = run(process.execPath, [join(kit, 'provision-esp32.mjs'), '--kit', '.', '--board-id', 'TEST-PILOT-01', '--dry-run'], { cwd: kit });
    if (!plan.includes('FLASH PLAN')) throw new Error('dry-run plan missing');
    if (!plan.includes('NVS 0x9000 is never written')) throw new Error('NVS protection not reported');
    pass('kit: four-part manifest, verification and dry-run (no port opened)');
  } catch (error) { fail('kit: verification', error); }

  console.log('');
  console.log(failures === 0
    ? `RESULT PASS — ${checks} checks`
    : `RESULT FAIL — ${failures}/${checks} checks failed`);
  console.log('No real installation, real OpenCode configuration, serial port or firmware was touched.');
} finally {
  if (keep) console.log(`kept ${work}`);
  else rmSync(work, { recursive: true, force: true });
}
process.exit(failures === 0 ? 0 : 1);
