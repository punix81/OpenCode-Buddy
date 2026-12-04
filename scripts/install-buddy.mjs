#!/usr/bin/env node
// Portable installer for the OpenCode Buddy app tree produced by
// scripts/package-portable.mjs. It never flashes firmware, never creates a real
// startup service and never modifies OpenCode unless --apply and an explicit
// plugin target are given.
//
// Usage (inside the extracted archive):
//   node install.mjs --prefix DIR --apply
//   node install.mjs --prefix DIR --plugin-project PROJECT --apply
//   node install.mjs --prefix DIR --plugin-global --apply
//   node install.mjs --prefix DIR --autostart-output FILE --apply
//   node install.mjs --prefix DIR --systemd-user --apply [--enable-service]
//   node install.mjs --prefix DIR --rollback --apply
//   node install.mjs --prefix DIR --diagnose
//   node install.mjs --prefix DIR --uninstall --plugin-project PROJECT --apply

import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir, platform as nodePlatform } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { linuxUnit } from './lib/startup.mjs';

const NODE_MAJOR = Number.parseInt(process.versions.node.split('.')[0] ?? '', 10);
if (!Number.isFinite(NODE_MAJOR) || NODE_MAJOR < 22) {
  console.error(`OpenCode Buddy requires Node.js 22 or newer; this is ${process.version}.`);
  console.error('Install Node.js 22+ from https://nodejs.org or the platform package manager, then re-run.');
  process.exit(2);
}

const here = dirname(fileURLToPath(import.meta.url));
const appDir = join(here, 'app');
const args = process.argv.slice(2);
const has = (flag) => args.includes(flag);
const valueOf = (flag) => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
};

if (has('--help') || has('-h')) {
  console.log(`OpenCode Buddy portable installer

  --prefix DIR              Installation prefix (Linux: ~/.local/share/opencode-buddy;
                            Windows: %LOCALAPPDATA%\\opencode-buddy)
  --plugin-project PROJECT  Add the plugin to that project's opencode.json/jsonc
  --plugin-global           Add the plugin to the user OpenCode configuration
  --autostart-output FILE   Generate a user startup definition (not enabled)
  --systemd-user            Install a systemd --user unit (Linux only)
  --unit-output FILE        Override the unit path (requires --systemd-user)
  --enable-service          Enable and start the user unit (requires --apply)
  --rollback                Swap the installed app with the previous version
  --diagnose                Run the read-only doctor on the installed app
  --uninstall               Remove only the owned app, launchers and plugin entry
  --apply                   Write changes (default is a dry-run)
  --platform linux|win32    Target platform (default: this host)
  --version                 Print the packaged application version

No firmware is ever flashed. No administrator/root rights are required.`);
  process.exit(0);
}

const platform = valueOf('--platform') ?? nodePlatform();
const apply = has('--apply');
const uninstall = has('--uninstall');
const rollback = has('--rollback');
const diagnose = has('--diagnose');
const pluginProject = valueOf('--plugin-project');
const pluginGlobal = has('--plugin-global');
const autostartOutput = valueOf('--autostart-output');
const systemdUser = has('--systemd-user');
const enableService = has('--enable-service');
const unitOutput = valueOf('--unit-output');

const expand = (value) => (value.startsWith('~') ? join(homedir(), value.slice(1)) : value);
const prefix = resolve(expand(valueOf('--prefix') ?? (platform === 'win32'
  ? join(process.env.LOCALAPPDATA ?? homedir(), 'opencode-buddy')
  : join(homedir(), '.local', 'share', 'opencode-buddy'))));
const app = join(prefix, 'app');
const manifest = join(prefix, 'install.json');
const bin = join(prefix, 'bin');
const previousDir = join(prefix, 'previous');
const previousApp = join(previousDir, 'app');
const launcherNames = platform === 'win32'
  ? ['opencode-buddy.cmd', 'opencode-buddy-run.cmd', 'opencode-buddy-doctor.cmd']
  : ['opencode-buddy', 'opencode-buddy-run', 'opencode-buddy-doctor'];
const unitPath = resolve(unitOutput ?? (process.env.XDG_CONFIG_HOME !== undefined
  ? join(process.env.XDG_CONFIG_HOME, 'systemd', 'user', 'opencode-buddy.service')
  : join(homedir(), '.config', 'systemd', 'user', 'opencode-buddy.service')));

if (!existsSync(appDir)) {
  console.error(`application tree not found at ${appDir}`);
  process.exit(2);
}
if (has('--version')) {
  console.log(readAppVersion(appDir) ?? 'unknown');
  process.exit(0);
}
if (pluginProject !== undefined && pluginGlobal) {
  console.error('choose either --plugin-project or --plugin-global');
  process.exit(2);
}
if (uninstall && rollback) {
  console.error('choose either --uninstall or --rollback');
  process.exit(2);
}
if (systemdUser && platform === 'win32') {
  console.error('--systemd-user is Linux-only');
  process.exit(2);
}
if (enableService && (!systemdUser || !apply)) {
  console.error('--enable-service requires --systemd-user and --apply');
  process.exit(2);
}
if (unitOutput !== undefined && !systemdUser) {
  console.error('--unit-output requires --systemd-user');
  process.exit(2);
}
if (enableService && basename(unitPath) !== 'opencode-buddy.service') {
  console.error('--enable-service requires the unit file to be named opencode-buddy.service');
  process.exit(2);
}
if (diagnose && (uninstall || rollback)) {
  console.error('--diagnose cannot be combined with --uninstall or --rollback');
  process.exit(2);
}

const sourceRelative = relative(prefix, here);
if (sourceRelative === '' || (!isAbsolute(sourceRelative) && sourceRelative !== '..' && !sourceRelative.startsWith('..' + sep))) {
  throw new Error('Installation prefix may not contain the extracted installer.');
}

function checksum(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function readAppVersion(directory) {
  try {
    const value = JSON.parse(readFileSync(join(directory, 'bridge', 'package.json'), 'utf8')).version;
    return typeof value === 'string' ? value : null;
  } catch {
    return null;
  }
}

function run(command, commandArgs, cwd = here) {
  const result = spawnSync(command, commandArgs, { cwd, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

// Like run(), but throws instead of exiting. Used after an app swap so a
// failed sub-step can be reported and the installation state recorded, never
// left half-configured with an exit that nobody handles.
function runStrict(command, commandArgs, cwd = here) {
  const result = spawnSync(command, commandArgs, { cwd, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} exited with status ${result.status ?? 1}`);
}

function nodeBin() {
  return process.execPath;
}

function pluginArgs(mode) {
  const result = ['--plugin', join(app, 'plugin', 'opencode-buddy')];
  if (pluginProject !== undefined) result.push('--project', resolve(pluginProject));
  if (pluginGlobal) result.push('--global');
  if (mode === 'uninstall') result.push('--uninstall');
  if (apply) result.push('--apply');
  return result;
}

function runDoctor() {
  const doctor = join(app, 'bridge', 'dist', 'cli', 'doctor.js');
  if (!existsSync(doctor)) {
    console.error(`doctor not found at ${doctor}; install the app first`);
    process.exit(2);
  }
  run(nodeBin(), [doctor]);
}

function installedManifest() {
  return existsSync(manifest) ? JSON.parse(readFileSync(manifest, 'utf8')) : null;
}

const installed = installedManifest();
if (installed !== null && (installed.schema !== 1 || installed.app !== app || installed.platform !== platform)) {
  throw new Error('Installation marker does not belong to this OpenCode Buddy prefix.');
}
const ownedPaths = [prefix, app, bin, manifest, previousDir, ...launcherNames.map((name) => join(bin, name))];
if (systemdUser || installed?.systemd) ownedPaths.push(unitPath);
for (const path of ownedPaths) {
  if (existsSync(path) && lstatSync(path).isSymbolicLink()) throw new Error('Installation paths may not be symlinks.');
}
if (installed === null && ([app, previousDir, ...launcherNames.map((name) => join(bin, name))].some(existsSync))) {
  throw new Error('The prefix contains an unowned app, previous version or launcher. Choose another prefix.');
}

function startupTarget(previous) {
  if (autostartOutput === undefined) return undefined;
  const path = resolve(autostartOutput);
  if (previous?.path && previous.path !== path) throw new Error('Remove the previous Buddy startup definition before changing its location.');
  if (existsSync(path) && (!previous || lstatSync(path).isSymbolicLink() || checksum(path) !== previous.sha256)) {
    throw new Error('The startup output already exists and is not owned by this installation.');
  }
  return path;
}

function writeLaunchers() {
  mkdirSync(bin, { recursive: true });
  const targets = platform === 'win32'
    ? [
        ['opencode-buddy.cmd', 'opencode-buddy.mjs'],
        ['opencode-buddy-run.cmd', 'opencode-buddy-run.mjs'],
        ['opencode-buddy-doctor.cmd', 'opencode-buddy-doctor.mjs'],
      ]
    : [
        ['opencode-buddy', 'opencode-buddy.mjs'],
        ['opencode-buddy-run', 'opencode-buddy-run.mjs'],
        ['opencode-buddy-doctor', 'opencode-buddy-doctor.mjs'],
      ];
  for (const [name, target] of targets) {
    const path = join(bin, name);
    if (platform === 'win32') {
      writeFileSync(path, `@echo off\r\nnode "%~dp0..\\app\\bin\\${target}" %*\r\n`);
    } else {
      writeFileSync(path, `#!/bin/sh\nexec node "${join(prefix, 'app', 'bin', target)}" "$@"\n`);
      chmodSync(path, 0o755);
    }
  }
  return join(bin, launcherNames[0]);
}

// Test-only fault injection. When both variables are absent the installer
// behaves exactly as in production. They are set only by
// scripts/test/install-robustness.test.mjs. BUDDY_INSTALL_TEST_FAULT accepts a
// single fault or a comma-separated list so a restore path can be exercised
// after an injected failure.
function failpoint(name) {
  const faults = (process.env.BUDDY_INSTALL_TEST_FAULT ?? '').split(',').map((value) => value.trim());
  if (process.env.BUDDY_INSTALL_TEST === '1' && faults.includes(name)) {
    throw new Error(`injected installer fault: ${name}`);
  }
}

// Copies the current app to prefix/previous/app and installs the packaged app.
// The copy (not a move) keeps a working app in place until the final swap, so a
// failed copy or a failed rename cannot leave the installation without an app.
// The old previous copy is moved aside, not deleted, until the new one is in
// place; a failure restores it instead of losing the rollback target.
function replaceApp() {
  mkdirSync(prefix, { recursive: true });
  const work = mkdtempSync(join(prefix, '.install-'));
  const next = join(work, 'next');
  const stagedPrevious = join(work, 'previous');
  const previousOld = join(work, 'previous-old');
  const old = join(work, 'old');
  let hadApp = false;
  let movedPrevious = false;
  let swapped = false;
  try {
    cpSync(appDir, next, { recursive: true });
    failpoint('copy-new-app');
    if (existsSync(app)) {
      hadApp = true;
      cpSync(app, stagedPrevious, { recursive: true });
      failpoint('copy-previous-app');
      if (existsSync(previousDir)) {
        renameSync(previousDir, previousOld);
        movedPrevious = true;
      }
      mkdirSync(previousDir, { recursive: true });
      failpoint('prepare-rollback');
      renameSync(stagedPrevious, previousApp);
      failpoint('rename-old-app');
      renameSync(app, old);
      try {
        failpoint('rename-new-app');
        renameSync(next, app);
        swapped = true;
      } catch (error) {
        if (!existsSync(app) && existsSync(old)) {
          try {
            renameSync(old, app);
          } catch (restoreError) {
            error.message += `; the original app remains at ${old}: ${restoreError.message}`;
          }
        }
        throw error;
      }
    } else {
      failpoint('rename-new-app');
      renameSync(next, app);
      swapped = true;
    }
  } catch (error) {
    // Never lose an existing rollback target when the new one is incomplete.
    if (movedPrevious) {
      try {
        if (existsSync(previousDir)) rmSync(previousDir, { recursive: true, force: true });
        if (existsSync(previousOld)) renameSync(previousOld, previousDir);
      } catch (restoreError) {
        error.message += `; the previous rollback target remains at ${previousOld}: ${restoreError.message}`;
      }
    }
    throw error;
  } finally {
    if (swapped) {
      try {
        rmSync(work, { recursive: true, force: true });
      } catch (error) {
        // The installation succeeded; a leftover staging directory is not a
        // reason to fail it. It is named and safe to remove manually.
        console.warn(`installation succeeded but the staging directory could not be removed: ${error.message}`);
      }
    }
  }
  return hadApp
    ? {
        version: installed?.version ?? readAppVersion(previousApp),
        path: previousApp,
        installedAt: installed?.installedAt ?? null,
      }
    : null;
}

// Merges the files a rollback stash holds back into the target directory.
// Nothing is overwritten: entries that collide with an existing path stay in
// the stash. Returns the stash path when anything could not be merged, or null
// when the stash is empty and was removed.
function mergeStash(stash, target) {
  try {
    for (const entry of readdirSync(stash)) {
      const from = join(stash, entry);
      const to = join(target, entry);
      if (existsSync(to)) continue; // never overwrite
      try {
        renameSync(from, to);
      } catch {
        // Keep the entry in the stash rather than losing or overwriting it.
      }
    }
  } catch {
    return stash;
  }
  try {
    if (readdirSync(stash).length === 0) {
      rmdirSync(stash);
      return null;
    }
    return stash;
  } catch {
    return stash;
  }
}

function writeManifest({ previous, systemd, startup }) {
  const now = new Date().toISOString();
  const content = {
    schema: 1,
    version: readAppVersion(app),
    platform,
    app,
    startup: startup ?? installed?.startup,
    systemd: systemd ?? installed?.systemd,
    previous: previous ?? installed?.previous,
    installedAt: installed?.installedAt ?? now,
    updatedAt: now,
  };
  writeFileSync(manifest, `${JSON.stringify(content, null, 2)}\n`);
  return content;
}

function systemdUnitFor() {
  return linuxUnit(prefix);
}

function installSystemdUnit() {
  const content = systemdUnitFor();
  if (existsSync(unitPath)) {
    if (!installed?.systemd || lstatSync(unitPath).isSymbolicLink() || checksum(unitPath) !== installed.systemd.sha256) {
      throw new Error(`The systemd unit ${unitPath} already exists and is not owned by this installation.`);
    }
  }
  mkdirSync(dirname(unitPath), { recursive: true });
  writeFileSync(unitPath, content);
  return { path: unitPath, sha256: checksum(unitPath), enabled: installed?.systemd?.enabled === true };
}

function enableSystemdUnit() {
  const reload = spawnSync('systemctl', ['--user', 'daemon-reload'], { stdio: 'inherit' });
  if (reload.error || reload.status !== 0) {
    throw new Error('systemctl --user daemon-reload failed; the unit was written but not enabled');
  }
  const enable = spawnSync('systemctl', ['--user', 'enable', '--now', 'opencode-buddy.service'], { stdio: 'inherit' });
  if (enable.error || enable.status !== 0) {
    throw new Error('systemctl --user enable --now failed; the unit was written but not enabled');
  }
}

function disableSystemdUnit() {
  const disable = spawnSync('systemctl', ['--user', 'disable', '--now', 'opencode-buddy.service'], { stdio: 'inherit' });
  if (disable.error || disable.status !== 0) {
    console.warn('systemctl --user disable --now failed; remove the unit manually if it is still enabled.');
  }
}

// --- uninstall --------------------------------------------------------------

if (uninstall) {
  if (pluginProject !== undefined || pluginGlobal) {
    run(nodeBin(), [join(appDir, 'scripts', 'install-buddy-plugin.mjs'), ...pluginArgs('uninstall')]);
  }
  if (!apply) {
    console.log(`DRY-RUN would remove ${prefix} (only OpenCode Buddy's own app, previous copy and launchers)`);
    if (installed?.systemd) console.log(`DRY-RUN would remove the owned unit ${installed.systemd.path} and disable it if enabled`);
    process.exit(0);
  }
  if (installed !== null) {
    const startup = installed.startup;
    if (typeof startup?.path === 'string' && existsSync(startup.path)) {
      if (!lstatSync(startup.path).isSymbolicLink() && checksum(startup.path) === startup.sha256) rmSync(startup.path);
      else console.warn('The startup definition was modified and was preserved.');
    }
    const systemd = installed.systemd;
    if (typeof systemd?.path === 'string' && existsSync(systemd.path)) {
      if (!lstatSync(systemd.path).isSymbolicLink() && checksum(systemd.path) === systemd.sha256) {
        if (systemd.enabled === true) disableSystemdUnit();
        rmSync(systemd.path);
        const reload = spawnSync('systemctl', ['--user', 'daemon-reload'], { stdio: 'ignore' });
        if (reload.error || reload.status !== 0) console.warn('systemctl --user daemon-reload failed after removing the unit.');
      } else {
        console.warn('The systemd unit was modified and was preserved.');
      }
    }
    rmSync(app, { recursive: true, force: true });
    rmSync(previousDir, { recursive: true, force: true });
    for (const name of launcherNames) rmSync(join(bin, name), { force: true });
    rmSync(manifest);
    // Remove only directories that are now empty; a user file keeps them.
    try {
      if (existsSync(bin) && readdirSync(bin).length === 0) rmdirSync(bin);
    } catch {
      // A non-empty or busy directory is left in place deliberately.
    }
    try {
      if (existsSync(prefix) && readdirSync(prefix).length === 0) rmdirSync(prefix);
    } catch {
      // A non-empty or busy prefix is left in place deliberately.
    }
  }
  console.log('Removed the owned app, previous copy, launchers and unit, if installed.');
  console.log('OpenCode itself, unrelated plugins, MCP servers, user configuration and settings are untouched.');
  process.exit(0);
}

// --- rollback ---------------------------------------------------------------

if (rollback) {
  if (installed === null) {
    console.error('no installation marker; cannot roll back');
    process.exit(2);
  }
  const previous = installed.previous;
  if (previous === null || typeof previous?.path !== 'string' || !existsSync(previous.path)) {
    console.error('no previous app is available; run an upgrade first');
    process.exit(2);
  }
  if (!existsSync(app)) {
    console.error(`the current app at ${app} is missing; reinstall before rolling back`);
    process.exit(2);
  }
  const previousVersion = readAppVersion(previous.path);
  if (previousVersion === null) {
    console.error(`the previous app at ${previous.path} has no readable version`);
    process.exit(2);
  }
  if (!apply) {
    console.log(`DRY-RUN would restore ${previousVersion} from ${previous.path}`);
    console.log(`and keep ${installed.version} as the new rollback target.`);
    console.log('Nothing modified. Re-run with --apply.');
    process.exit(0);
  }
  const currentVersion = installed.version ?? readAppVersion(app);
  const work = mkdtempSync(join(prefix, '.rollback-'));
  const current = join(work, 'current');
  const previousOld = join(work, 'previous-old');
  let movedCurrent = false;
  let previousMoved = false;
  let previousDirStashed = false;
  let newPreviousInstalled = false;
  let keepStaging = false;
  let swapped = false;
  let restored = false;
  try {
    failpoint('rollback-stash-current');
    if (existsSync(app)) {
      renameSync(app, current);
      movedCurrent = true;
    }
    failpoint('rollback-restore-previous');
    renameSync(previous.path, app);
    previousMoved = true;
    // Never delete the previous directory: stash it. It is normally empty at
    // this point (the previous app moved out), but anything it contains must
    // survive every failure path.
    if (existsSync(previousDir)) {
      if (readdirSync(previousDir).length === 0) {
        rmdirSync(previousDir);
      } else {
        renameSync(previousDir, previousOld);
        previousDirStashed = true;
      }
    }
    mkdirSync(previousDir, { recursive: true });
    failpoint('rollback-prepare-previous');
    if (movedCurrent) {
      renameSync(current, previousApp);
      newPreviousInstalled = true;
      failpoint('rollback-install-previous');
    }
    failpoint('rollback-manifest');
    writeManifest({ previous: { version: currentVersion, path: previousApp, installedAt: installed.installedAt ?? null } });
    swapped = true;
    console.log(`rolled back to ${readAppVersion(app) ?? previousVersion}`);
    console.log(`previous target is now ${currentVersion}`);
    console.log('The plugin entry, startup definition, unit and settings were not changed.');
    if (previousDirStashed) {
      // Anything the stash held must survive the swap: move what fits back
      // into the previous directory, never overwriting, and keep the rest in
      // the staging directory with a pointer.
      const recovery = mergeStash(previousOld, previousDir);
      if (recovery !== null) {
        keepStaging = true;
        console.warn(`the previous directory contained unexpected files; they are preserved at ${recovery}`);
      } else {
        previousDirStashed = false;
      }
    }
  } catch (error) {
    // Undo the swap in reverse order, best effort. Never delete anything.
    if (newPreviousInstalled && existsSync(previousApp) && !existsSync(current)) {
      try {
        failpoint('rollback-undo-previous');
        renameSync(previousApp, current);
        newPreviousInstalled = false;
      } catch (restoreError) {
        error.message += `; the current app remains at ${previousApp}: ${restoreError.message}`;
      }
    }
    if (previousDirStashed) {
      try {
        failpoint('rollback-undo-stash');
        if (existsSync(previousDir)) {
          if (readdirSync(previousDir).length === 0) {
            rmdirSync(previousDir);
          } else {
            throw new Error('the stashed previous directory is not empty');
          }
        }
        renameSync(previousOld, previousDir);
        previousDirStashed = false;
      } catch (restoreError) {
        error.message += `; the previous rollback target shell remains at ${previousOld}: ${restoreError.message}`;
      }
    }
    if (previousMoved && existsSync(app) && !existsSync(previous.path)) {
      try {
        failpoint('rollback-undo-restore');
        renameSync(app, previous.path);
        previousMoved = false;
      } catch (restoreError) {
        error.message += `; the previous app remains at ${app}: ${restoreError.message}`;
      }
    }
    if (movedCurrent && existsSync(current) && !existsSync(app)) {
      try {
        failpoint('rollback-undo-current');
        renameSync(current, app);
        movedCurrent = false;
      } catch (restoreError) {
        error.message += `; the current app remains at ${current}: ${restoreError.message}`;
      }
    }
    restored = !newPreviousInstalled && !previousDirStashed && !previousMoved && !movedCurrent;
    if (!restored) {
      error.message += `; recovery staging kept at ${work}`;
    }
    throw error;
  } finally {
    if (!keepStaging && (swapped || restored)) {
      try {
        rmSync(work, { recursive: true, force: true });
      } catch (error) {
        // The rollback completed; a leftover staging directory is not a
        // reason to fail it. It is named and safe to remove manually.
        console.warn(`the rollback completed but the staging directory could not be removed: ${error.message}`);
      }
    } else {
      console.error(`the staging directory is kept for manual recovery: ${work}`);
    }
  }
  process.exit(0);
}

// --- diagnose only ----------------------------------------------------------

if (diagnose && !apply) {
  runDoctor();
  process.exit(0);
}

// --- dry-run ----------------------------------------------------------------

if (!apply) {
  console.log(`DRY-RUN prefix=${prefix} platform=${platform} version=${readAppVersion(appDir) ?? 'unknown'}`);
  console.log(`would copy ${appDir} -> ${prefix}/app`);
  console.log(`would create ${join(bin, launcherNames[0])} (and the run/doctor launchers)`);
  if (existsSync(app)) console.log(`would keep the current app as ${previousApp} for --rollback`);
  if (systemdUser) console.log(`would write ${unitPath}${enableService ? ' and enable it' : ' (not enabled)'}`);
  if (pluginProject !== undefined || pluginGlobal) {
    run(nodeBin(), [join(appDir, 'scripts', 'install-buddy-plugin.mjs'), ...pluginArgs('install')]);
  }
  if (autostartOutput !== undefined) {
    run(nodeBin(), [join(appDir, 'scripts', 'autostart.mjs'), '--platform', platform, '--app-dir', prefix, '--output', resolve(autostartOutput)]);
  }
  console.log('Nothing modified. Re-run with --apply.');
  process.exit(0);
}

// --- install/upgrade --------------------------------------------------------

const startupPath = startupTarget(installed?.startup);
const previous = replaceApp();

// The app may already be upgraded at this point. Every post-step is guarded so
// a failure is never silent and never destroys a version: both the new app
// (already installed) and the previous app (in previous/) survive, and the
// manifest is repaired to describe reality so recovery stays possible.
const postFailures = [];
const noteFailure = (label, error) => {
  postFailures.push(`${label}: ${error.message}`);
};

let launcher = null;
try {
  failpoint('write-launchers');
  launcher = writeLaunchers();
} catch (error) {
  noteFailure('launchers', error);
}
let systemd = installed?.systemd;
if (systemdUser) {
  try {
    failpoint('install-systemd');
    systemd = installSystemdUnit();
  } catch (error) {
    noteFailure('systemd unit', error);
  }
}

let startup = installed?.startup;
if (startupPath !== undefined) {
  try {
    failpoint('startup-definition');
    runStrict(nodeBin(), [join(appDir, 'scripts', 'autostart.mjs'), '--platform', platform, '--app-dir', prefix, '--output', startupPath, '--apply']);
    startup = { path: startupPath, sha256: checksum(startupPath) };
  } catch (error) {
    noteFailure('startup definition', error);
  }
}

let manifestWritten = false;
try {
  failpoint('install-manifest');
  writeManifest({ previous, systemd, startup });
  manifestWritten = true;
} catch (error) {
  noteFailure('install manifest', error);
}

if (postFailures.length > 0) {
  console.error(`FAIL the app was upgraded to ${readAppVersion(app) ?? 'unknown'} but ${postFailures.join('; ')}`);
  if (previous === null) {
    console.error('this was a fresh install; the app is present but not fully configured.');
  } else {
    console.error(`the app is upgraded and the previous app (${previous.version ?? 'unknown'}) is preserved at ${previous.path}; both versions are intact.`);
  }
  if (!manifestWritten) {
    console.error('the install manifest still describes the previous state; --rollback may refuse and the manifest may need manual repair.');
  }
  console.error('Fix the cause and re-run the installer; no version was deleted.');
  process.exit(1);
}
console.log(`installed ${prefix} (${readAppVersion(app) ?? 'unknown'})`);
console.log(`launcher ${launcher}`);
if (systemdUser) console.log(`systemd unit ${unitPath}${enableService ? '' : ' (written, not enabled)'}`);

if (pluginProject !== undefined || pluginGlobal) {
  run(nodeBin(), [join(appDir, 'scripts', 'install-buddy-plugin.mjs'), ...pluginArgs('install')]);
}

if (enableService) {
  try {
    enableSystemdUnit();
    const current = installedManifest();
    writeManifest({ previous: current?.previous, systemd: { ...current?.systemd, enabled: true }, startup: current?.startup });
    console.log('systemd user unit enabled and started.');
  } catch (error) {
    console.error(`FAIL ${error.message}`);
    console.error('The app is installed; enable the unit manually after fixing systemd.');
    process.exit(1);
  }
}

if (diagnose) runDoctor();
console.log('No firmware was flashed. Start the bridge with the launcher when a compatible device is present.');
