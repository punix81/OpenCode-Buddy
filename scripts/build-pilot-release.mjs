#!/usr/bin/env node
// Builds the complete Pilot Edition release under release/:
//   - Linux x64 portable archive
//   - Windows x64 portable archive (explicit Linux cross-build)
//   - blank-board provisioning kit
//   - documentation bundle
//   - isolated installer tests, privacy audit and SHA256SUMS
//
// It never flashes, never opens a serial port, never touches the real user
// installation or the real OpenCode configuration, and never contacts GitHub.
//
// Usage:
//   node scripts/build-pilot-release.mjs
//   node scripts/build-pilot-release.mjs --out release --skip-tests

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = resolve(fileURLToPath(new URL('.', import.meta.url)));
const repo = resolve(here, '..');
const args = process.argv.slice(2);
const valueOf = (flag) => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
};
const out = resolve(valueOf('--out') ?? join(repo, 'release'));
const skipTests = args.includes('--skip-tests');
const hostOnly = args.includes('--host-only');
const acknowledgeKitFirmwarePaths = args.includes('--acknowledge-kit-firmware-paths');
const version = JSON.parse(readFileSync(join(repo, 'bridge', 'package.json'), 'utf8')).version;
if (version !== '0.3.0') {
  console.error(`expected distribution version 0.3.0, found ${version}`);
  process.exit(2);
}

// A failed generation must never leave an older SHA256SUMS or PASS marker
// that looks like a current, valid release. Remove every generated index and
// report up front; a failed run leaves nothing that can be mistaken for
// approval. The archives themselves are inputs, not claims of validity.
for (const stale of [
  'SHA256SUMS',
  'BUILD-INFO.json',
  'PILOT-README.md',
  'audit-distribution.txt',
  'audit-distribution.json',
  'DISTRIBUTION-GAPS.md',
]) {
  rmSync(join(out, stale), { force: true });
}

function run(command, argv, options = {}) {
  execFileSync(command, argv, { stdio: 'inherit', ...options });
}

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function gitValue(argv) {
  try {
    return execFileSync('git', argv, { cwd: repo, encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}

mkdirSync(out, { recursive: true });
const commit = gitValue(['rev-parse', 'HEAD']);
const dirty = gitValue(['status', '--porcelain']) !== '';

console.log('== 1/7 build Linux portable archive ==');
run(process.execPath, [join(repo, 'scripts', 'package-portable.mjs'), '--out', out, '--platform', 'linux']);

console.log('== 2/7 build Windows portable archive (explicit cross-build) ==');
run(process.execPath, [join(repo, 'scripts', 'package-portable.mjs'), '--out', out, '--platform', 'win32', '--cross']);

console.log('== 3/7 build blank-board provisioning kit ==');
if (hostOnly) {
  for (const file of [
    `opencode-buddy-provisioning-kit-${version}.tar.gz`,
    `opencode-buddy-provisioning-kit-${version}.zip`,
  ]) {
    if (!existsSync(join(out, file))) {
      console.error(`--host-only requires the existing kit archive ${file}`);
      process.exit(2);
    }
  }
  console.log('SKIP kit rebuild (host-only); existing kit archives are preserved');
} else {
  run(process.execPath, [join(repo, 'scripts', 'build-firmware-kit.mjs'), '--out', out]);
}

console.log('== 4/7 build documentation bundle ==');
const docsName = `pilot-docs-${version}`;
const docsStage = join(out, docsName);
rmSync(docsStage, { recursive: true, force: true });
mkdirSync(docsStage, { recursive: true });
// The public bundle contains only public documentation. Manufacturing and
// provisioning documents are internal material: they stay in the repository
// and in the internal kit, clearly marked, and never ship to colleagues.
const publicDocs = [
  'quickstart-en.md',
  'quickstart-fr.md',
  'quickstart-de.md',
  'gesture-card.html',
  'gesture-card.md',
  'release-notes-0.3.0.md',
  'release-notes-host.md',
  'distribution-gaps.md',
  'windows-native-validation.md',
];
for (const file of publicDocs) {
  cpSync(join(repo, 'docs', 'pilot', file), join(docsStage, file));
}
cpSync(join(repo, 'LICENSE'), join(docsStage, 'LICENSE'));
const docsTar = join(out, `${docsName}.tar.gz`);
rmSync(docsTar, { force: true });
run('tar', ['-czf', docsTar, '-C', out, docsName]);
writeFileSync(`${docsTar}.sha256`, `${sha256(docsTar)}  ${docsName}.tar.gz\n`);

console.log('== 5/7 isolated installer tests ==');
if (skipTests) {
  console.log('SKIP tests requested');
} else {
  run(process.execPath, [join(repo, 'scripts', 'test-pilot-release.mjs'), '--release', out]);
}

console.log('== 6/7 privacy and backup audit ==');
let auditText = '';
try {
  const auditArgs = [
    join(repo, 'scripts', 'audit-distribution.mjs'),
    '--release', out,
    '--json', join(out, 'audit-distribution.json'),
  ];
  if (acknowledgeKitFirmwarePaths) auditArgs.push('--acknowledge-kit-firmware-paths');
  auditText = execFileSync(process.execPath, auditArgs, { encoding: 'utf8' });
  console.log(auditText);
} catch (error) {
  auditText = `${error.stdout ?? ''}${error.stderr ?? ''}`;
  console.error(auditText);
  writeFileSync(join(out, 'audit-distribution.txt'), auditText);
  console.error('Audit failed. No SHA256SUMS were written.');
  process.exit(1);
}
writeFileSync(join(out, 'audit-distribution.txt'), `${auditText.trim()}\n`);

console.log('== 7/7 release index and SHA256SUMS ==');
cpSync(join(repo, 'docs', 'pilot', 'distribution-gaps.md'), join(out, 'DISTRIBUTION-GAPS.md'));
const provisioningManifest = JSON.parse(readFileSync(join(repo, 'provisioning', 'pilot-manifest.json'), 'utf8'));
const rc1Manifest = JSON.parse(readFileSync(join(repo, 'firmware', 'rc1-manifest.json'), 'utf8'));
const pluginVersion = JSON.parse(readFileSync(join(repo, 'plugin', 'opencode-buddy', 'package.json'), 'utf8')).version;
const firmwareImage = provisioningManifest.image;
const firmwareShort = `${firmwareImage.sha256.slice(0, 8)}…`;
const kitRiskAcknowledged = auditText.includes('ACCEPTED-RISK');

const buildInfo = {
  schema: 2,
  version,
  edition: 'Pilot Edition',
  builtAt: new Date().toISOString(),
  commit,
  dirty,
  commits: {
    hostBuild: commit,
    // Not recorded for the preserved image: deriving it from HEAD would be a
    // guess, so it is recorded as null instead of copied from the build commit.
    firmwareSource: null,
    firmwareSourceNote: 'The preserved firmware image was not rebuilt; the repository does not record the commit that produced it. NOT VERIFIED.',
  },
  versions: {
    distribution: version,
    bridge: version, // distribution and bridge versions are bumped together
    plugin: pluginVersion,
    firmware: provisioningManifest.firmwareVersion,
    protocol: provisioningManifest.protocolMajor,
  },
  firmware: {
    version: provisioningManifest.firmwareVersion,
    applicationSha256: firmwareImage.sha256,
    applicationSize: firmwareImage.size,
    applicationLabel: firmwareImage.label ?? null,
    sourceBuild: firmwareImage.sourceBuild ?? null,
    rc1Preserved: rc1Manifest.sha256,
    rc1PreservedSize: rc1Manifest.size,
    includedInHostPackages: false,
  },
  platforms: {
    linux: {
      archive: `opencode-buddy-${version}-linux-x64.tar.gz`,
      nativeBuild: true,
      nativeValidation: false,
      validation: 'Installer and QA executed on Linux in isolated directories (AUTOMATED). Not hardware-validated.',
    },
    win32: {
      archive: `opencode-buddy-${version}-win32-x64.zip`,
      nativeBuild: false,
      nativeValidation: false,
      validation: 'Never executed on Windows. --platform win32 tests are AUTOMATED/MOCK. Cross-built from Linux.',
    },
  },
  provisioning: {
    kit: `opencode-buddy-provisioning-kit-${version}.tar.gz`,
    flashed: false,
    status: kitRiskAcknowledged ? 'blocked-pending-product-owner-decision' : 'clean',
    privacyFinding: kitRiskAcknowledged
      ? 'The preserved validated firmware.bin embeds multiple Arduino core source paths containing the build operator home directory. The host packages are clean. Not approved for handover.'
      : null,
  },
  enclosure: { stl: false, note: 'hardware/enclosure contains no model; see DISTRIBUTION-GAPS.md' },
  node: { required: '>=22', bundled: false },
  githubOperations: false,
};
writeFileSync(join(out, 'BUILD-INFO.json'), `${JSON.stringify(buildInfo, null, 2)}\n`);

const kitWarning = kitRiskAcknowledged
  ? `> **PROVISIONING KIT NOT CLEARED FOR HANDOVER.** The preserved validated \`firmware.bin\` embeds
> Arduino core source paths containing the build operator's home directory. The Linux and Windows
> host packages are clean and can be distributed. The provisioning kit is included for review only:
> do not hand it to a colleague or flash a new board until the Product Owner either accepts this
> closed-pilot risk or authorizes a path-clean rebuild and its hardware validation.

`
  : '';
const readme = `# OpenCode Buddy ${version} — Pilot Edition artifacts

${kitWarning}Built ${buildInfo.builtAt} from commit ${commit ?? 'unknown'}${dirty ? ' (working tree dirty)' : ''}.

## Artifacts

| File | Purpose |
| --- | --- |
| \`opencode-buddy-${version}-linux-x64.tar.gz\` | Linux x64 host distribution (install, doctor, systemd user unit, rollback, uninstall) |
| \`opencode-buddy-${version}-win32-x64.zip\` | Windows x64 host distribution (PowerShell, named pipe, USB detection, autostart, rollback) |
| \`opencode-buddy-provisioning-kit-${version}.tar.gz\` / \`.zip\` | Blank ESP32-C3 kit: bootloader, partition table, OTA selector, application, manifest, provisioning CLI |
| \`pilot-docs-${version}.tar.gz\` | Public pilot documentation (quickstarts EN/FR/DE, gesture card, release notes, distribution gaps) |
| \`SHA256SUMS\` | SHA-256 of the deliverables above and the reports |
| \`BUILD-INFO.json\` | Schema, host build commit, firmware source commitment status, versions, platform validation flags, privacy status |
| \`audit-distribution.txt\` / \`.json\` | Privacy/backup audit of the staged trees and archives |
| \`DISTRIBUTION-GAPS.md\` | Known gaps, including the missing enclosure STL |

Verify everything:

\`\`\`sh
sha256sum -c SHA256SUMS
\`\`\`

## Status

- Firmware: ${firmwareImage.label ?? 'validated image'} \`${firmwareShort}\` (${provisioningManifest.firmwareVersion}), preserved; no firmware was changed.
- RC1 \`${rc1Manifest.sha256.slice(0, 8)}…\` remains frozen and is not part of the pilot kit.
- Linux packages were installed, upgraded, rolled back and uninstalled in isolated directories.
- Windows is an **explicit Linux cross-build**; native Windows validation is pending. The named-pipe
  host is compiled on first install.
- The provisioning kit is verified and dry-run only. **No new board was flashed.**
${kitRiskAcknowledged ? '- **The provisioning kit is blocked pending a privacy decision**: the preserved firmware binary embeds\n  build paths with the operator home directory. See `DISTRIBUTION-GAPS.md` section 8.\n' : ''}- **No enclosure STL exists**; see \`DISTRIBUTION-GAPS.md\`.
- No personal token, API key, model, MCP configuration, path, OpenCode data or flash backup is in
  the archives.

## Hardware

The three boards must be provisioned one at a time with explicit approval, then checked with the
per-board manufacturing checklist (internal, kept with the kit; see \`DISTRIBUTION-GAPS.md\`).
Do not run a VMware USB campaign. Do not flash the development unit or overwrite its NVS.
`;
writeFileSync(join(out, 'PILOT-README.md'), readme);

const deliverables = [
  `opencode-buddy-${version}-linux-x64.tar.gz`,
  `opencode-buddy-${version}-win32-x64.zip`,
  `opencode-buddy-provisioning-kit-${version}.tar.gz`,
  `opencode-buddy-provisioning-kit-${version}.zip`,
  `pilot-docs-${version}.tar.gz`,
  'PILOT-README.md',
  'DISTRIBUTION-GAPS.md',
  'BUILD-INFO.json',
  'audit-distribution.txt',
  'audit-distribution.json',
];
const lines = [];
for (const name of deliverables) {
  const path = join(out, name);
  if (!existsSync(path)) {
    console.error(`missing deliverable ${name}`);
    process.exit(1);
  }
  lines.push(`${sha256(path)}  ${name}`);
}
lines.sort();
writeFileSync(join(out, 'SHA256SUMS'), `${lines.join('\n')}\n`);

console.log('');
console.log('PILOT RELEASE READY');
for (const name of deliverables) {
  const path = join(out, name);
  console.log(`${String(statSync(path).size).padStart(10)} B  ${sha256(path)}  ${name}`);
}
console.log(`SHA256SUMS=${join(out, 'SHA256SUMS')}`);
if (kitRiskAcknowledged) {
  console.log('');
  console.log('WARNING: provisioning kit blocked pending Product Owner decision (firmware build paths).');
  console.log('The host packages are clean; do not hand over or flash the kit until that decision.');
}
console.log('No firmware was flashed, no serial port was opened and no GitHub operation was performed.');
