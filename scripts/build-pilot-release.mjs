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
  readdirSync,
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
for (const entry of readdirSync(join(repo, 'docs', 'pilot'), { withFileTypes: true })) {
  cpSync(join(repo, 'docs', 'pilot', entry.name), join(docsStage, entry.name), { recursive: entry.isDirectory() });
}
cpSync(join(repo, 'LICENSE'), join(docsStage, 'LICENSE'));
cpSync(join(repo, 'provisioning', 'pilot-manifest.json'), join(docsStage, 'pilot-manifest.json'));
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
const kitRiskAcknowledged = auditText.includes('ACCEPTED-RISK');

const buildInfo = {
  schema: 1,
  version,
  edition: 'Pilot Edition',
  builtAt: new Date().toISOString(),
  commit,
  dirty,
  firmware: {
    version: '0.2.0',
    applicationSha256: 'e7149e622e92dd6fc19c39af72bc6c8b868c34d6381fddb818da3129a0d9fcac',
    rc1Preserved: 'dd7d1d5727ae1e36e0a799fe248ea42f66d831593e5f0a5538b2196b287cce63',
    includedInHostPackages: false,
  },
  platforms: {
    linux: { archive: `opencode-buddy-${version}-linux-x64.tar.gz`, nativeBuild: true, nativeValidation: false },
    win32: { archive: `opencode-buddy-${version}-win32-x64.zip`, nativeBuild: false, nativeValidation: false },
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
| \`pilot-docs-${version}.tar.gz\` | Quickstarts EN/FR/DE, printable gesture card, manufacturing checklist, release notes, gaps |
| \`SHA256SUMS\` | SHA-256 of the deliverables above and the reports |
| \`BUILD-INFO.json\` | Commit, versions, native-validation flags and enclosure state |
| \`audit-distribution.txt\` / \`.json\` | Privacy/backup audit of the staged trees and archives |
| \`DISTRIBUTION-GAPS.md\` | Known gaps, including the missing enclosure STL |

Verify everything:

\`\`\`sh
sha256sum -c SHA256SUMS
\`\`\`

## Status

- Firmware: validated multi-session image \`e7149e62…\` (0.2.0), preserved; no firmware was changed.
- RC1 \`dd7d1d57…\` remains frozen and is not part of the pilot kit.
- Linux packages were installed, upgraded, rolled back and uninstalled in isolated directories.
- Windows is an **explicit Linux cross-build**; native Windows validation is pending. The named-pipe
  host is compiled on first install.
- The provisioning kit is verified and dry-run only. **No new board was flashed.**
${kitRiskAcknowledged ? '- **The provisioning kit is blocked pending a privacy decision**: the preserved firmware binary embeds\n  build paths with the operator home directory. See `DISTRIBUTION-GAPS.md` section 8.\n' : ''}- **No enclosure STL exists**; see \`DISTRIBUTION-GAPS.md\`.
- No personal token, API key, model, MCP configuration, path, OpenCode data or flash backup is in
  the archives.

## Hardware

The three boards must be provisioned one at a time with explicit approval, then checked with
\`docs/manufacturing-checklist.md\`. Do not run a VMware USB campaign. Do not flash the development
unit or overwrite its NVS.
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
