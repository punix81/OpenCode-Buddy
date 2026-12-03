// Exercises the manual rollback procedure documented in
// docs/audit-multi-session-2026-12-02.md §9 in an isolated temporary home.
// It never stops a service, never touches the real installation and never opens
// a serial port. The procedure must restore exact components by rename, must
// not create dist/dist or opencode-buddy/opencode-buddy, and must be reversible.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

function write(path, content) {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, content);
}

function makeFixture(label) {
  const root = mkdtempSync(join(tmpdir(), `buddy-rollback-doc-${label}-`));
  const home = join(root, 'home');
  const app = join(home, '.local', 'share', 'opencode-buddy', 'app');
  const backup = join(home, '.local', 'share', 'opencode-buddy', 'backups', 'reliability-9914355', 'app');
  // Current 0.1.1 installation.
  write(join(app, 'bridge', 'dist', 'bridge.js'), 'current-bridge-0.1.1\n');
  write(join(app, 'plugin', 'opencode-buddy', 'index.js'), 'current-plugin-0.1.1\n');
  write(join(app, 'plugin', 'opencode-buddy', 'package.json'), '{"version":"0.1.1"}\n');
  // Independent 0.1.0 backup.
  write(join(backup, 'bridge', 'dist', 'bridge.js'), 'backup-bridge-0.1.0\n');
  write(join(backup, 'plugin', 'opencode-buddy', 'index.js'), 'backup-plugin-0.1.0\n');
  write(join(backup, 'plugin', 'opencode-buddy', 'package.json'), '{"version":"0.1.0"}\n');
  return { root, home, app, backup };
}

const PROCEDURE = `
set -eu
app="$HOME/.local/share/opencode-buddy/app"
backup="$HOME/.local/share/opencode-buddy/backups/reliability-9914355/app"
stamp="teststamp"

test -f "$backup/bridge/dist/bridge.js"
test -f "$backup/plugin/opencode-buddy/index.js"
sha256sum "$backup/bridge/dist/bridge.js" "$backup/plugin/opencode-buddy/index.js" >/dev/null

stage_dist="$app/bridge/dist.stage-$stamp"
stage_plugin="$app/plugin/opencode-buddy.stage-$stamp"
test ! -e "$stage_dist"
test ! -e "$stage_plugin"

if [ -d "$app/bridge/dist.rollback-9914355" ]; then
  cp -a "$app/bridge/dist.rollback-9914355" "$stage_dist"
else
  cp -a "$backup/bridge/dist" "$stage_dist"
fi
if [ -d "$app/plugin/opencode-buddy.rollback-9914355" ]; then
  cp -a "$app/plugin/opencode-buddy.rollback-9914355" "$stage_plugin"
else
  cp -a "$backup/plugin/opencode-buddy" "$stage_plugin"
fi

test ! -e "$stage_dist/dist"
test ! -e "$stage_plugin/opencode-buddy"
grep -q '"version":"0.1.0"' "$stage_plugin/package.json"
sha256sum "$stage_dist/bridge.js" "$stage_plugin/index.js" >/dev/null

mv "$app/bridge/dist" "$app/bridge/dist.failed-$stamp"
mv "$stage_dist" "$app/bridge/dist"
mv "$app/plugin/opencode-buddy" "$app/plugin/opencode-buddy.failed-$stamp"
mv "$stage_plugin" "$app/plugin/opencode-buddy"

test ! -e "$app/bridge/dist/dist"
test ! -e "$app/plugin/opencode-buddy/opencode-buddy"
grep -q '"version":"0.1.0"' "$app/plugin/opencode-buddy/package.json"
test "$(cat "$app/bridge/dist/bridge.js")" = "backup-bridge-0.1.0"
test "$(cat "$app/plugin/opencode-buddy/index.js")" = "backup-plugin-0.1.0"

# Reverse the rollback by rename, as documented.
mv "$app/bridge/dist" "$app/bridge/dist.restored-$stamp"
mv "$app/bridge/dist.failed-$stamp" "$app/bridge/dist"
mv "$app/plugin/opencode-buddy" "$app/plugin/opencode-buddy.restored-$stamp"
mv "$app/plugin/opencode-buddy.failed-$stamp" "$app/plugin/opencode-buddy"

test ! -e "$app/bridge/dist/dist"
test ! -e "$app/plugin/opencode-buddy/opencode-buddy"
grep -q '"version":"0.1.1"' "$app/plugin/opencode-buddy/package.json"
test "$(cat "$app/bridge/dist/bridge.js")" = "current-bridge-0.1.1"
`;

function runProcedure(label, { quick }) {
  const fixture = makeFixture(label);
  try {
    if (quick) {
      for (const [from, to] of [
        ['bridge/dist', 'bridge/dist.rollback-9914355'],
        ['plugin/opencode-buddy', 'plugin/opencode-buddy.rollback-9914355'],
      ]) {
        const source = join(fixture.backup, from);
        const target = join(fixture.app, to);
        mkdirSync(target, { recursive: true });
        const cp = execFileSync('cp', ['-a', `${source}/.`, target], { encoding: 'utf8' });
        assert.equal(cp, '');
      }
    }
    const script = join(fixture.root, 'rollback.sh');
    writeFileSync(script, PROCEDURE);
    execFileSync('sh', [script], {
      env: { ...process.env, HOME: fixture.home },
      stdio: 'pipe',
    });

    assert.equal(readFileSync(join(fixture.app, 'bridge', 'dist', 'bridge.js'), 'utf8'), 'current-bridge-0.1.1\n');
    assert.equal(readFileSync(join(fixture.app, 'plugin', 'opencode-buddy', 'index.js'), 'utf8'), 'current-plugin-0.1.1\n');
    assert.equal(readFileSync(join(fixture.backup, 'bridge', 'dist', 'bridge.js'), 'utf8'), 'backup-bridge-0.1.0\n');
    assert.equal(readFileSync(join(fixture.backup, 'plugin', 'opencode-buddy', 'index.js'), 'utf8'), 'backup-plugin-0.1.0\n');
    assert.equal(existsSync(join(fixture.app, 'bridge', 'dist', 'dist')), false);
    assert.equal(existsSync(join(fixture.app, 'plugin', 'opencode-buddy', 'opencode-buddy')), false);
    assert.equal(existsSync(join(fixture.app, 'bridge', 'dist.failed-teststamp')), false);
    assert.equal(existsSync(join(fixture.app, 'bridge', 'dist.restored-teststamp')), true);
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
  }
}

test('rollback from the quick copies uses rename only and is reversible', () => {
  runProcedure('quick', { quick: true });
});

test('rollback from the independent backup stages to an absent path and is reversible', () => {
  runProcedure('backup', { quick: false });
});
