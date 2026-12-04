// Fault-injection tests for the portable installer's app swap and rollback
// preservation. Every test runs in an isolated prefix; no real installation,
// service, OpenCode configuration or serial port is used.
//
// The installer exposes a test-only seam: BUDDY_INSTALL_TEST=1 plus
// BUDDY_INSTALL_TEST_FAULT=<name>. It is inert when those variables are absent.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const repo = fileURLToPath(new URL('../..', import.meta.url));

function makeFixture(label) {
  const root = mkdtempSync(join(tmpdir(), `buddy-${label}-`));
  const archive = join(root, 'extracted');
  const app = join(archive, 'app');
  const installer = join(archive, 'install.mjs');
  const prefix = join(root, 'prefix');
  for (const path of [
    join(app, 'plugin', 'opencode-buddy'),
    join(app, 'bridge'),
    join(app, 'scripts'),
    prefix,
  ]) {
    mkdirSync(path, { recursive: true });
  }
  for (const script of ['install-buddy-plugin.mjs', 'autostart.mjs', 'lib']) {
    cpSync(join(repo, 'scripts', script), join(app, 'scripts', script), { recursive: true });
  }
  mkdirSync(join(archive, 'lib'), { recursive: true });
  cpSync(join(repo, 'scripts', 'lib', 'startup.mjs'), join(archive, 'lib', 'startup.mjs'));
  cpSync(join(repo, 'scripts', 'install-buddy.mjs'), installer);
  writeFileSync(join(app, 'plugin', 'opencode-buddy', 'index.js'), '');
  writeFileSync(join(app, 'bridge', 'package.json'), '{"version":"0.2.0"}\n');

  const install = (args, extraEnv = {}) => execFileSync(
    process.execPath,
    [installer, '--prefix', prefix, ...args],
    { encoding: 'utf8', stdio: 'pipe', env: { ...process.env, ...extraEnv } },
  );
  const installFault = (fault, args) => install(args, {
    BUDDY_INSTALL_TEST: '1',
    BUDDY_INSTALL_TEST_FAULT: fault,
  });
  const sourceVersion = (version) => writeFileSync(join(app, 'bridge', 'package.json'), `{"version":"${version}"}\n`);
  const installed = () => JSON.parse(readFileSync(join(prefix, 'install.json'), 'utf8'));
  const installedVersion = () => JSON.parse(readFileSync(join(prefix, 'app', 'bridge', 'package.json'), 'utf8')).version;
  const previousVersion = () => JSON.parse(readFileSync(join(prefix, 'previous', 'app', 'bridge', 'package.json'), 'utf8')).version;
  const marker = join(prefix, 'app', 'original-marker.txt');
  return {
    root,
    app,
    prefix,
    install,
    installFault,
    sourceVersion,
    installed,
    installedVersion,
    previousVersion,
    marker,
  };
}

function withFixture(label, body) {
  const fixture = makeFixture(label);
  try {
    body(fixture);
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
  }
}

function assertOriginalIntact(fixture, version = '0.2.0') {
  assert.equal(fixture.installedVersion(), version);
  assert.equal(readFileSync(fixture.marker, 'utf8'), 'original');
  assert.equal(fixture.installed().version, version);
}

function installOriginal(fixture, extraArgs = []) {
  fixture.install(['--apply', ...extraArgs]);
  writeFileSync(fixture.marker, 'original');
}

function assertInjected(fn) {
  assert.throws(fn, (error) => {
    const text = `${error.message}\n${error.stdout ?? ''}\n${error.stderr ?? ''}`;
    assert.match(text, /injected installer fault/);
    return true;
  });
}

test('a failure copying the new app leaves the installed app untouched', () => withFixture('copy-new', (fixture) => {
  installOriginal(fixture);
  fixture.sourceVersion('0.3.0');
  assertInjected(() => fixture.installFault('copy-new-app', ['--apply']));
  assertOriginalIntact(fixture);
  assert.equal(existsSync(join(fixture.prefix, 'previous')), false);
}));

test('a failure copying the previous app leaves the installed app untouched', () => withFixture('copy-previous', (fixture) => {
  installOriginal(fixture);
  fixture.sourceVersion('0.3.0');
  fixture.install(['--apply']);
  assert.equal(fixture.installed().previous.version, '0.2.0');
  writeFileSync(fixture.marker, 'original');
  fixture.sourceVersion('0.4.0');
  assertInjected(() => fixture.installFault('copy-previous-app', ['--apply']));
  assertOriginalIntact(fixture, '0.3.0');
  assert.equal(fixture.installed().previous.version, '0.2.0');
  assert.equal(fixture.previousVersion(), '0.2.0');
}));

test('a failure renaming the old installation preserves the app and the previous rollback target', () => withFixture('rename-old', (fixture) => {
  installOriginal(fixture);
  fixture.sourceVersion('0.3.0');
  fixture.install(['--apply']);
  writeFileSync(fixture.marker, 'original');
  fixture.sourceVersion('0.4.0');
  assertInjected(() => fixture.installFault('rename-old-app', ['--apply']));
  assertOriginalIntact(fixture, '0.3.0');
  assert.equal(fixture.installed().previous.version, '0.2.0');
  assert.equal(fixture.previousVersion(), '0.2.0');
}));

test('a failure renaming the new installation restores the original app and previous target', () => withFixture('rename-new', (fixture) => {
  installOriginal(fixture);
  fixture.sourceVersion('0.3.0');
  fixture.install(['--apply']);
  writeFileSync(fixture.marker, 'original');
  fixture.sourceVersion('0.4.0');
  assertInjected(() => fixture.installFault('rename-new-app', ['--apply']));
  assertOriginalIntact(fixture, '0.3.0');
  assert.equal(fixture.installed().previous.version, '0.2.0');
  assert.equal(fixture.previousVersion(), '0.2.0');
  assert.equal(existsSync(join(fixture.prefix, 'app', 'app')), false);
  assert.equal(existsSync(join(fixture.prefix, 'app', 'dist', 'dist')), false);
}));

test('a failure preparing the rollback never deletes an existing previous app', () => withFixture('prepare-rollback', (fixture) => {
  installOriginal(fixture);
  fixture.sourceVersion('0.3.0');
  fixture.install(['--apply']);
  writeFileSync(fixture.marker, 'original');
  fixture.sourceVersion('0.4.0');
  assertInjected(() => fixture.installFault('prepare-rollback', ['--apply']));
  assertOriginalIntact(fixture, '0.3.0');
  assert.equal(fixture.installed().previous.version, '0.2.0');
  assert.equal(fixture.previousVersion(), '0.2.0');
}));

test('an upgrade with an existing previous copy replaces it with the immediately prior app', () => withFixture('upgrade-chain', (fixture) => {
  installOriginal(fixture);
  fixture.sourceVersion('0.3.0');
  fixture.install(['--apply']);
  assert.equal(fixture.installedVersion(), '0.3.0');
  assert.equal(fixture.previousVersion(), '0.2.0');
  fixture.sourceVersion('0.4.0');
  fixture.install(['--apply']);
  assert.equal(fixture.installedVersion(), '0.4.0');
  assert.equal(fixture.previousVersion(), '0.3.0');
  assert.equal(fixture.installed().previous.version, '0.3.0');
  assert.equal(existsSync(join(fixture.prefix, 'previous', 'app', 'original-marker.txt')), false);
}));

test('the Windows code path shares the same upgrade, rollback and fault protection (AUTOMATED/MOCK)', () => withFixture('windows', (fixture) => {
  installOriginal(fixture, ['--platform', 'win32']);
  assert.equal(existsSync(join(fixture.prefix, 'bin', 'opencode-buddy.cmd')), true);
  fixture.sourceVersion('0.3.0');
  fixture.install(['--platform', 'win32', '--apply']);
  assert.equal(fixture.installedVersion(), '0.3.0');
  assert.equal(fixture.previousVersion(), '0.2.0');
  fixture.install(['--platform', 'win32', '--rollback', '--apply']);
  assert.equal(fixture.installedVersion(), '0.2.0');
  assert.equal(fixture.previousVersion(), '0.3.0');

  writeFileSync(fixture.marker, 'original');
  fixture.sourceVersion('0.4.0');
  assertInjected(() => fixture.installFault('rename-new-app', ['--platform', 'win32', '--apply']));
  assertOriginalIntact(fixture, '0.2.0');
  assert.equal(fixture.previousVersion(), '0.3.0');

  fixture.install(['--platform', 'win32', '--uninstall', '--apply']);
  assert.equal(existsSync(join(fixture.prefix, 'app')), false);
}));

test('failed swaps leave their staging directory for recovery instead of deleting evidence', () => withFixture('evidence', (fixture) => {
  installOriginal(fixture);
  fixture.sourceVersion('0.3.0');
  assertInjected(() => fixture.installFault('rename-new-app', ['--apply']));
  const staging = readdirSync(fixture.prefix).filter((name) => name.startsWith('.install-'));
  assert.equal(staging.length, 1);
  assertOriginalIntact(fixture);
}));

// --- rollback fault injection ------------------------------------------------

function upgradeToThree(fixture) {
  installOriginal(fixture);
  fixture.sourceVersion('0.3.0');
  fixture.install(['--apply']);
  assert.equal(fixture.installedVersion(), '0.3.0');
  assert.equal(fixture.previousVersion(), '0.2.0');
}

function rollbackFault(fixture, fault) {
  return fixture.installFault(fault, ['--rollback', '--apply']);
}

function stagingDirs(fixture, prefix = '.rollback-') {
  return readdirSync(fixture.prefix).filter((name) => name.startsWith(prefix));
}

test('rollback: a failure before the swap keeps the app and the previous intact', () => withFixture('rb-stash', (fixture) => {
  upgradeToThree(fixture);
  assertInjected(() => rollbackFault(fixture, 'rollback-stash-current'));
  assert.equal(fixture.installedVersion(), '0.3.0');
  assert.equal(fixture.previousVersion(), '0.2.0');
  assert.equal(stagingDirs(fixture).length, 0, 'nothing was moved, nothing to keep');
}));

test('rollback: a failure restoring the previous app returns to the pre-rollback state', () => withFixture('rb-restore', (fixture) => {
  upgradeToThree(fixture);
  assertInjected(() => rollbackFault(fixture, 'rollback-restore-previous'));
  assert.equal(fixture.installedVersion(), '0.3.0');
  assert.equal(fixture.previousVersion(), '0.2.0');
  assert.equal(stagingDirs(fixture).length, 0);
  assert.equal(fixture.installed().version, '0.3.0');
}));

test('rollback: a failure creating the new previous restores the pre-rollback state', () => withFixture('rb-prepare', (fixture) => {
  upgradeToThree(fixture);
  assertInjected(() => rollbackFault(fixture, 'rollback-prepare-previous'));
  assert.equal(fixture.installedVersion(), '0.3.0');
  assert.equal(fixture.previousVersion(), '0.2.0');
  assert.equal(stagingDirs(fixture).length, 0);
  assert.equal(fixture.installed().previous.version, '0.2.0');
}));

test('rollback: a failure moving the current app aside restores the pre-rollback state', () => withFixture('rb-move', (fixture) => {
  upgradeToThree(fixture);
  assertInjected(() => rollbackFault(fixture, 'rollback-install-previous'));
  assert.equal(fixture.installedVersion(), '0.3.0');
  assert.equal(fixture.previousVersion(), '0.2.0');
  assert.equal(stagingDirs(fixture).length, 0);
  assert.equal(fixture.installed().previous.version, '0.2.0');
}));

test('rollback: a failure writing the install manifest restores the pre-rollback state', () => withFixture('rb-manifest', (fixture) => {
  upgradeToThree(fixture);
  assertInjected(() => rollbackFault(fixture, 'rollback-manifest'));
  // Full restore: the manifest still describes the post-upgrade state and is
  // consistent with the restored app.
  assert.equal(fixture.installedVersion(), '0.3.0');
  assert.equal(fixture.previousVersion(), '0.2.0');
  assert.equal(fixture.installed().version, '0.3.0');
  assert.equal(fixture.installed().previous.version, '0.2.0');
  assert.equal(stagingDirs(fixture).length, 0);
}));

test('rollback: when the restore itself fails, the staging is kept with recovery paths', () => withFixture('rb-undo-restore', (fixture) => {
  upgradeToThree(fixture);
  assertInjected(() => rollbackFault(fixture, 'rollback-manifest,rollback-undo-restore'));
  const staging = stagingDirs(fixture);
  assert.equal(staging.length, 1, 'the staging must survive a failed restore');
  // The 0.2.0 app is intact at prefix/app; the 0.3.0 app is staged; nothing
  // was deleted.
  assert.equal(fixture.installedVersion(), '0.2.0');
  assert.equal(
    JSON.parse(readFileSync(join(fixture.prefix, staging[0], 'current', 'bridge', 'package.json'), 'utf8')).version,
    '0.3.0',
  );
}));

test('rollback: when moving the current app back fails, both versions survive', () => withFixture('rb-undo-current', (fixture) => {
  upgradeToThree(fixture);
  assertInjected(() => rollbackFault(fixture, 'rollback-manifest,rollback-undo-current'));
  const staging = stagingDirs(fixture);
  assert.equal(staging.length, 1, 'the staging must survive');
  // 0.2.0 was moved back to previous/, the 0.3.0 app is kept in staging.
  assert.equal(existsSync(join(fixture.prefix, 'app')), false);
  assert.equal(fixture.previousVersion(), '0.2.0');
  assert.equal(
    JSON.parse(readFileSync(join(fixture.prefix, staging[0], 'current', 'bridge', 'package.json'), 'utf8')).version,
    '0.3.0',
  );
}));

test('rollback: when reinstalling the stashed previous fails, no version is lost', () => withFixture('rb-undo-previous', (fixture) => {
  upgradeToThree(fixture);
  assertInjected(() => rollbackFault(fixture, 'rollback-manifest,rollback-undo-previous'));
  // The 0.3.0 app is still the rollback target; the 0.2.0 app is at app/.
  assert.equal(fixture.installedVersion(), '0.2.0');
  assert.equal(fixture.previousVersion(), '0.3.0');
}));

test('rollback: a non-empty previous directory is stashed and preserved, never overwritten', () => withFixture('rb-nonempty', (fixture) => {
  upgradeToThree(fixture);
  // An unexpected user file in previous/ must not be deleted by the rollback.
  const keep = join(fixture.prefix, 'previous', 'user-keep.txt');
  writeFileSync(keep, 'user data');
  fixture.install(['--rollback', '--apply']);
  assert.equal(fixture.installedVersion(), '0.2.0');
  // The unexpected file survives somewhere with a pointer, or in place.
  const candidates = [keep, ...stagingDirs(fixture).map((name) => join(fixture.prefix, name, 'previous-old', 'user-keep.txt'))];
  const found = candidates.filter((path) => existsSync(path));
  assert.equal(found.length, 1, 'the unexpected file must be preserved exactly once');
}));

test('rollback: the Windows code path shares the same fault protection (AUTOMATED/MOCK)', () => withFixture('rb-windows', (fixture) => {
  installOriginal(fixture, ['--platform', 'win32']);
  fixture.sourceVersion('0.3.0');
  fixture.install(['--platform', 'win32', '--apply']);
  assertInjected(() => fixture.installFault('rollback-manifest', ['--platform', 'win32', '--rollback', '--apply']));
  assert.equal(fixture.installedVersion(), '0.3.0');
  assert.equal(fixture.previousVersion(), '0.2.0');
  assert.equal(fixture.installed().version, '0.3.0');
}));

// --- post-upgrade failure handling (after replaceApp) ------------------------

test('post-upgrade: a launcher failure leaves both versions and a consistent manifest', () => withFixture('post-launchers', (fixture) => {
  installOriginal(fixture);
  fixture.sourceVersion('0.3.0');
  assertInjected(() => fixture.installFault('write-launchers', ['--apply']));
  assert.equal(fixture.installedVersion(), '0.3.0');
  assert.equal(fixture.previousVersion(), '0.2.0');
  // The manifest is repaired to describe reality, not the previous state.
  assert.equal(fixture.installed().version, '0.3.0');
  assert.equal(fixture.installed().previous.version, '0.2.0');
}));

test('post-upgrade: a systemd-unit failure leaves the unit untouched and the manifest consistent', () => withFixture('post-systemd', (fixture) => {
  const unit = join(fixture.root, 'buddy.service');
  installOriginal(fixture, ['--systemd-user', '--unit-output', unit]);
  const unitBefore = readFileSync(unit, 'utf8');
  fixture.sourceVersion('0.3.0');
  assertInjected(() => fixture.installFault('install-systemd', ['--systemd-user', '--unit-output', unit, '--apply']));
  assert.equal(fixture.installedVersion(), '0.3.0');
  assert.equal(fixture.previousVersion(), '0.2.0');
  assert.equal(fixture.installed().version, '0.3.0');
  assert.equal(readFileSync(unit, 'utf8'), unitBefore, 'the pre-existing unit must not be modified');
}));

test('post-upgrade: a startup-definition failure leaves the definition untouched and the manifest consistent', () => withFixture('post-startup', (fixture) => {
  const desktop = join(fixture.root, 'autostart.desktop');
  installOriginal(fixture, ['--autostart-output', desktop]);
  const desktopBefore = existsSync(desktop) ? readFileSync(desktop, 'utf8') : null;
  fixture.sourceVersion('0.3.0');
  assertInjected(() => fixture.installFault('startup-definition', ['--autostart-output', desktop, '--apply']));
  assert.equal(fixture.installedVersion(), '0.3.0');
  assert.equal(fixture.previousVersion(), '0.2.0');
  assert.equal(fixture.installed().version, '0.3.0');
  if (desktopBefore !== null) assert.equal(readFileSync(desktop, 'utf8'), desktopBefore);
}));

test('post-upgrade: a manifest-write failure preserves both versions and says so', () => withFixture('post-manifest', (fixture) => {
  installOriginal(fixture);
  fixture.sourceVersion('0.3.0');
  assertInjected(() => fixture.installFault('install-manifest', ['--apply']));
  assert.equal(fixture.installedVersion(), '0.3.0');
  assert.equal(fixture.previousVersion(), '0.2.0');
  // The stale manifest may remain; the failure is loud and nothing is deleted.
  assert.equal(fixture.installed().version, '0.2.0');
}));
