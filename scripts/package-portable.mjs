#!/usr/bin/env node
// Builds a portable OpenCode Buddy application tree. The end user does not need
// TypeScript, a compiler or npm: the tree contains the compiled bridge, the
// runtime dependencies (SerialPort prebuilds) and the plugin.
//
// A Windows tree must be built and tested on Windows for a native release. The
// pilot build also supports an explicit cross-build from Linux (`--cross`);
// such a tree is labelled non-native in BUILD-INFO.json and compiles its
// named-pipe host with the in-box Windows compiler at install time.
//
// Usage:
//   node scripts/package-portable.mjs --out release
//   node scripts/package-portable.mjs --out release --platform win32 --cross
//   node scripts/package-portable.mjs --out release --no-archive

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = resolve(fileURLToPath(new URL('.', import.meta.url)));
const repo = resolve(here, '..');
const args = process.argv.slice(2);
const valueOf = (flag) => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
};
const outRoot = resolve(valueOf('--out') ?? join(repo, 'release'));
const platform = valueOf('--platform') ?? process.platform;
const cross = args.includes('--cross');
const archive = !args.includes('--no-archive');

if (!['linux', 'win32'].includes(platform)) throw new Error('platform must be linux or win32');
if (platform !== process.platform) {
  if (!cross) throw new Error('Build the portable package on its target operating system, or pass --cross explicitly.');
  if (!(process.platform === 'linux' && platform === 'win32' && process.arch === 'x64')) {
    throw new Error('The only supported cross-build is Linux x64 -> Windows x64.');
  }
}
const nativeBuild = platform === process.platform;
const version = JSON.parse(readFileSync(join(repo, 'bridge', 'package.json'), 'utf8')).version;
const pluginVersion = JSON.parse(readFileSync(join(repo, 'plugin', 'opencode-buddy', 'package.json'), 'utf8')).version;
const provisioningManifest = JSON.parse(readFileSync(join(repo, 'provisioning', 'pilot-manifest.json'), 'utf8'));
const name = `opencode-buddy-${version}-${platform}-${process.arch}`;
const stage = join(outRoot, name);
const app = join(stage, 'app');

function run(command, commandArgs, cwd) {
  execFileSync(command, commandArgs, { cwd, stdio: 'inherit' });
}

function checksum(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

rmSync(stage, { recursive: true, force: true });
mkdirSync(app, { recursive: true });

console.log('== compile bridge ==');
run(process.execPath, [join(repo, 'bridge', 'node_modules', 'typescript', 'bin', 'tsc'), '-p', 'tsconfig.build.json'], join(repo, 'bridge'));

console.log('== copy application ==');
cpSync(join(repo, 'bridge', 'dist'), join(app, 'bridge', 'dist'), { recursive: true });
cpSync(join(repo, 'bridge', 'package.json'), join(app, 'bridge', 'package.json'));
cpSync(join(repo, 'bridge', 'package-lock.json'), join(app, 'bridge', 'package-lock.json'));
cpSync(join(repo, 'plugin', 'opencode-buddy'), join(app, 'plugin', 'opencode-buddy'), {
  recursive: true,
  filter: (source) => !source.endsWith('.test.mjs') && basename(source) !== 'eslint.config.mjs',
});
// Only the scripts needed by a host installation: plugin configuration,
// startup generation and the supervisor. The provisioning kit and the firmware
// manifests are deliberately absent from the colleague packages.
mkdirSync(join(app, 'scripts', 'lib'), { recursive: true });
for (const file of ['opencode-plugin-config.mjs', 'startup.mjs']) {
  cpSync(join(repo, 'scripts', 'lib', file), join(app, 'scripts', 'lib', file));
}
for (const file of ['install-buddy-plugin.mjs', 'autostart.mjs']) {
  cpSync(join(repo, 'scripts', file), join(app, 'scripts', file));
}
mkdirSync(join(app, 'bin', 'lib'), { recursive: true });
cpSync(join(repo, 'scripts', 'run-bridge.mjs'), join(app, 'bin', 'opencode-buddy-run.mjs'));
cpSync(join(repo, 'scripts', 'lib', 'supervisor.mjs'), join(app, 'bin', 'lib', 'supervisor.mjs'));

const launcher = `#!/usr/bin/env node
// Portable launcher: no TypeScript, no npm, no global install.
import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const cli = resolve(here, '..', 'bridge', 'dist', 'cli', 'live.js');
const child = spawn(process.execPath, [cli, ...process.argv.slice(2)], { stdio: 'inherit' });
child.on('exit', (code) => process.exit(code ?? 1));
`;
const doctor = `#!/usr/bin/env node
// Read-only installation doctor.
import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const cli = resolve(here, '..', 'bridge', 'dist', 'cli', 'doctor.js');
const child = spawn(process.execPath, [cli, ...process.argv.slice(2)], { stdio: 'inherit' });
child.on('exit', (code) => process.exit(code ?? 1));
`;
mkdirSync(join(app, 'bin'), { recursive: true });
writeFileSync(join(app, 'bin', 'opencode-buddy.mjs'), launcher);
writeFileSync(join(app, 'bin', 'opencode-buddy-doctor.mjs'), doctor);

console.log('== install runtime dependencies (no dev, no compile at user install) ==');
const npmArgs = ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--prefer-offline'];
// All arguments are fixed. The package directory is passed as cwd, never as shell code.
if (process.platform === 'win32') {
  run(join(process.env.SystemRoot, 'System32', 'cmd.exe'), ['/d', '/c', 'npm.cmd', ...npmArgs], join(app, 'bridge'));
} else {
  run('npm', npmArgs, join(app, 'bridge'));
}
// The runtime never invokes node_modules/.bin. Removing it avoids Unix symlinks
// in the Windows zip and keeps only the modules the bridge actually imports.
rmSync(join(app, 'bridge', 'node_modules', '.bin'), { recursive: true, force: true });

console.log('== portable installer and platform wrappers ==');
cpSync(join(repo, 'scripts', 'install-buddy.mjs'), join(stage, 'install.mjs'));
mkdirSync(join(stage, 'lib'), { recursive: true });
cpSync(join(repo, 'scripts', 'lib', 'startup.mjs'), join(stage, 'lib', 'startup.mjs'));
if (platform === 'win32') {
  mkdirSync(join(stage, 'windows'), { recursive: true });
  for (const file of ['install.ps1', 'uninstall.ps1', 'rollback.ps1', 'doctor.ps1', 'build-pipe-host.ps1', 'pipe-host.cs', 'README.md']) {
    cpSync(join(repo, 'installer', 'windows', file), join(stage, 'windows', file));
  }
} else {
  mkdirSync(join(stage, 'linux'), { recursive: true });
  for (const file of ['install.sh', 'uninstall.sh', 'doctor.sh', 'install-service.sh']) {
    cpSync(join(repo, 'installer', 'linux', file), join(stage, 'linux', file));
  }
}

console.log('== documentation and notices ==');
mkdirSync(join(stage, 'docs'), { recursive: true });
for (const file of [
  'quickstart-en.md',
  'quickstart-fr.md',
  'quickstart-de.md',
  'gesture-card.md',
  'gesture-card.html',
  'release-notes-host.md',
]) {
  cpSync(join(repo, 'docs', 'pilot', file), join(stage, 'docs', file));
}
cpSync(join(repo, 'LICENSE'), join(stage, 'LICENSE'));
cpSync(join(repo, 'docs', 'licenses.md'), join(stage, 'THIRD_PARTY_NOTICES.md'));
cpSync(join(repo, 'docs', 'evidence', 'phase-6-sbom.json'), join(stage, 'sbom.cdx.json'));
run(process.execPath, [join(repo, 'scripts', 'collect-licenses.mjs'), '--app', app, '--out', join(stage, 'THIRD_PARTY_LICENSES')]);

const pipeHostIncluded = platform === 'win32' && existsSync(join(app, 'bridge', 'dist', 'ipc', 'pipe-host.exe'));
writeFileSync(
  join(stage, 'BUILD-INFO.json'),
  `${JSON.stringify({
    schema: 1,
    version,
    platform,
    arch: process.arch,
    buildHost: `${process.platform}-${process.arch}`,
    nativeBuild,
    nativeValidation: false,
    node: { required: '>=22', bundled: false },
    pluginVersion,
    firmware: {
      included: false,
      provisionedApplicationSha256: provisioningManifest.image.sha256,
      note: 'The Buddy is already provisioned; this host package never flashes firmware.',
    },
    pipeHost: platform === 'win32'
      ? {
          included: pipeHostIncluded,
          builtAtInstall: !pipeHostIncluded,
          reason: pipeHostIncluded
            ? 'Compiled on the Windows build host and included.'
            : 'Cross-built package: install.ps1 compiles pipe-host.exe with the in-box .NET Framework compiler.',
        }
      : { applicable: false },
  }, null, 2)}\n`,
);

writeFileSync(
  join(stage, 'INSTALL.txt'),
  `OpenCode Buddy ${version} Pilot Edition — ${platform}/${process.arch}\n` +
    `Built on ${process.platform}-${process.arch}; native validation: NOT PERFORMED.\n\n` +
    'Prerequisite: Node.js 22 or newer. It is not bundled.\n' +
    'Verify the archive SHA-256 before extracting. No firmware is included or flashed.\n' +
    'No personal token, API key, model, MCP configuration, path or OpenCode data is included.\n\n' +
    (platform === 'win32'
      ? 'Windows (PowerShell, user scope, no administrator):\n' +
        '  powershell -ExecutionPolicy Bypass -File windows\\install.ps1 -PluginProject C:\\path\\to\\project\n' +
        '  # review the dry-run, then add -Apply\n' +
        '  # optional: add -AutoStart\n' +
        '  # default prefix: %LOCALAPPDATA%\\opencode-buddy\n' +
        'The named-pipe host is compiled on first install with the in-box .NET Framework compiler.\n'
      : 'Linux (user scope, no sudo):\n' +
        '  ./linux/install.sh --plugin-project /path/to/project\n' +
        '  # review the dry-run, then add --apply\n' +
        '  # optional user service: ./linux/install-service.sh --apply\n' +
        '  # default prefix: ~/.local/share/opencode-buddy\n') +
    '\nDoctor: linux/doctor.sh (or windows\\doctor.ps1)\n' +
    'Uninstall: linux/uninstall.sh --apply (or windows\\uninstall.ps1 -Apply)\n' +
    'Read docs/quickstart-en.md, quickstart-fr.md or quickstart-de.md.\n',
);

const sums = [];
function walk(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) walk(path);
    else if (entry.name !== 'SHA256SUMS') sums.push(`${checksum(path)}  ${path.slice(stage.length + 1).split('\\').join('/')}`);
  }
}
walk(stage);
sums.sort();
writeFileSync(join(stage, 'SHA256SUMS'), `${sums.join('\n')}\n`);

let bytes = 0;
function count(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) count(path);
    else bytes += statSync(path).size;
  }
}
count(stage);
console.log(`stage=${stage} files=${sums.length + 1} bytes=${bytes}`);

if (archive) {
  if (platform === 'win32' && process.platform === 'win32') {
    console.log('archive skipped on native Windows; use installer/windows/build.ps1 (Compress-Archive).');
  } else {
    const target = platform === 'win32'
      ? join(outRoot, `${name}.zip`)
      : join(outRoot, `${name}.tar.gz`);
    // zip updates an existing archive; remove it first so removed files cannot
    // survive from a previous build.
    rmSync(target, { force: true });
    if (platform === 'win32') {
      run('zip', ['-qr', target, name], outRoot);
    } else {
      run('tar', ['-czf', target, '-C', outRoot, name]);
    }
    const hash = checksum(target);
    writeFileSync(`${target}.sha256`, `${hash}  ${basename(target)}\n`);
    console.log(`archive=${target}`);
    console.log(`sha256=${hash}`);
  }
}
