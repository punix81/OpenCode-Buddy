#!/usr/bin/env node
// Assembles the blank-board provisioning kit from the real PlatformIO build
// outputs. It never flashes, never opens a serial port and never reads NVS.
//
// The kit pins the validated application e7149e62… (419 696 B). The binary is
// not stored in git (*.bin is ignored); this script copies it from the local
// build directory and verifies it against provisioning/pilot-manifest.json.
//
// Usage:
//   node scripts/build-firmware-kit.mjs
//   node scripts/build-firmware-kit.mjs --out release/kits --no-archive
//   node scripts/build-firmware-kit.mjs --build-dir firmware/.pio/build/supermini

import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { validateManifest, verifyKit, manifestDigest } from './lib/provisioning.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..');
const args = process.argv.slice(2);
const valueOf = (flag) => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
};

const manifestPath = resolve(valueOf('--manifest') ?? join(repo, 'provisioning', 'pilot-manifest.json'));
const buildDir = resolve(valueOf('--build-dir') ?? join(repo, 'firmware', '.pio', 'build', 'supermini'));
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const outRoot = resolve(valueOf('--out') ?? join(repo, 'release'));
const kitName = `opencode-buddy-provisioning-kit-${manifest.distributionVersion}`;
const stage = join(outRoot, kitName);
const archive = !args.includes('--no-archive');

const manifestErrors = validateManifest(manifest);
if (manifestErrors.length > 0) {
  console.error('manifest is invalid:');
  for (const error of manifestErrors) console.error(`  FAIL ${error}`);
  process.exit(1);
}

function platformioPackage(name) {
  const core = process.env.PLATFORMIO_CORE_DIR ?? join(homedir(), '.platformio');
  return join(core, 'packages', name);
}

const sources = new Map([
  ['bootloader', join(buildDir, 'bootloader.bin')],
  ['partition-table', join(buildDir, 'partitions.bin')],
  ['application', join(buildDir, 'firmware.bin')],
  [
    'ota-data',
    valueOf('--boot-app0') ??
      join(platformioPackage('framework-arduinoespressif32'), 'tools', 'partitions', 'boot_app0.bin'),
  ],
]);

console.log(`== verify source artifacts ==`);
console.log(`manifest ${manifestPath}`);
for (const part of manifest.parts) {
  const source = sources.get(part.name);
  if (source === undefined || !existsSync(source)) {
    console.error(`FAIL ${part.name}: source not found at ${source ?? '(unknown)'}`);
    process.exit(1);
  }
  const bytes = readFileSync(source);
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (bytes.length !== part.size || digest !== part.sha256) {
    console.error(`FAIL ${part.name}: ${source} is ${bytes.length} B sha256 ${digest}`);
    console.error(`     expected ${part.size} B sha256 ${part.sha256}`);
    process.exit(1);
  }
  console.log(`OK   ${part.name.padEnd(15)} ${part.offset} ${String(bytes.length).padStart(7)} B ${digest}`);
}

rmSync(stage, { recursive: true, force: true });
mkdirSync(join(stage, 'lib'), { recursive: true });

console.log('== stage kit ==');
for (const part of manifest.parts) {
  copyFileSync(sources.get(part.name), join(stage, part.file));
}
copyFileSync(manifestPath, join(stage, 'manifest.json'));
copyFileSync(join(repo, 'provisioning', 'README.md'), join(stage, 'README.md'));
copyFileSync(join(repo, 'scripts', 'provision-esp32.mjs'), join(stage, 'provision-esp32.mjs'));
copyFileSync(join(repo, 'scripts', 'lib', 'provisioning.mjs'), join(stage, 'lib', 'provisioning.mjs'));
copyFileSync(join(repo, 'LICENSE'), join(stage, 'LICENSE'));
copyFileSync(join(repo, 'docs', 'licenses.md'), join(stage, 'THIRD_PARTY_NOTICES.md'));

// The staged kit is checked again from disk: a copy error must never produce a
// kit that only looks valid.
const stagedManifest = JSON.parse(readFileSync(join(stage, 'manifest.json'), 'utf8'));
const verification = verifyKit(stagedManifest, stage);
if (!verification.ok) {
  console.error('staged kit failed verification:');
  for (const error of verification.errors) console.error(`  FAIL ${error}`);
  process.exit(1);
}
const manifestSha256 = manifestDigest(readFileSync(join(stage, 'manifest.json')));

function checksumFile(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

const sums = [];
function walk(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) walk(path);
    else if (entry.name !== 'SHA256SUMS') sums.push(`${checksumFile(path)}  ${path.slice(stage.length + 1).split('\\').join('/')}`);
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
console.log(`stage=${stage}`);
console.log(`files=${sums.length + 1} bytes=${bytes}`);
console.log(`manifest_sha256=${manifestSha256}`);
console.log(`application_sha256=${manifest.image.sha256}`);

if (archive) {
  const tar = join(outRoot, `${kitName}.tar.gz`);
  const zip = join(outRoot, `${kitName}.zip`);
  // zip updates an existing archive; remove both first so a removed part can
  // never survive from a previous kit build.
  rmSync(tar, { force: true });
  rmSync(zip, { force: true });
  execFileSync('tar', ['-czf', tar, '-C', outRoot, kitName], { stdio: 'inherit' });
  execFileSync('zip', ['-qr', zip, kitName], { cwd: outRoot, stdio: 'inherit' });
  for (const file of [tar, zip]) {
    const digest = checksumFile(file);
    writeFileSync(`${file}.sha256`, `${digest}  ${basename(file)}\n`);
    console.log(`archive=${file}`);
    console.log(`sha256=${digest}`);
  }
}
