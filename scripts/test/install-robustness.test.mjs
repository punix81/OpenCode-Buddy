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
