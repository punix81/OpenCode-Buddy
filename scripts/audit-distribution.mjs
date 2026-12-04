#!/usr/bin/env node
// Audits the pilot release for personal data, private backups and accidental
// firmware images in the host packages. It scans both the staged trees and the
// archive contents.
//
// The audit derives the operator's user name and home directory from the current
// environment instead of hard-coding them, so the repository never stores the
// very markers it forbids.
//
// Usage:
//   node scripts/audit-distribution.mjs --release release
//   node scripts/audit-distribution.mjs --release release --json report.json

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir, userInfo } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';

const args = process.argv.slice(2);
const valueOf = (flag) => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
};
const release = resolve(valueOf('--release') ?? 'release');
const reportFile = valueOf('--json');
// The preserved validated firmware embeds Arduino core source paths from its
// build machine. A path-clean rebuild would be a different, unvalidated image.
// This flag acknowledges the finding for a controlled release review; it does
// not approve distribution and it is recorded in the report.
const acknowledgeKitFirmwarePaths = args.includes('--acknowledge-kit-firmware-paths');

if (!existsSync(release)) {
  console.error(`release directory not found: ${release}`);
  process.exit(2);
}

const home = homedir();
const user = userInfo().username;
const findings = [];
const acceptedRisks = [];
const passes = [];

function addPass(message) {
  passes.push(message);
}

function addFail(scope, message) {
  findings.push({ scope, message });
}

function isText(bytes) {
  if (bytes.includes(0)) return false;
  // A rough UTF-8/text heuristic; binaries are checked by name instead.
  return true;
}

// Personal build paths from ANY machine, not only this one. The current-user
// scan is kept, but it proves nothing on its own: a kit built on another
// workstation carries that account's name, and a root build leaks /root/.
// Placeholders with angle brackets (<operator>, <user>, <opérateur>) are not
// flagged.
const BUILD_PATH_PATTERNS = [
  { re: /\/home\/[a-z_][a-z0-9._-]{1,31}(\/|$)/, label: 'Linux home path' },
  { re: /\/root(\/|$)/, label: 'root home path' },
  { re: /[A-Za-z]:[\\/](Users|Documents and Settings)[\\/][A-Za-z0-9._-]+([\\/]|$)/i, label: 'Windows user path' },
  { re: /\/Users\/[A-Za-z0-9._-]+(\/|$)/, label: 'macOS user path' },
];
const MAC = /\b(?:[0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}\b/g;
const EMAIL = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const PRIVATE_KEY = /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/;
const PLACEHOLDER_MACS = new Set([
  'aa:bb:cc:dd:ee:ff',
  '00:00:00:00:00:00',
  'ff:ff:ff:ff:ff:ff',
  '11:22:33:44:55:66',
]);
const EMAIL_EXEMPT = /(^|\/)(node_modules\/.*|package-lock\.json|LICENSE|THIRD_PARTY_NOTICES\.md|sbom\.cdx\.json|THIRD_PARTY_LICENSES\/.*)$/;
const HOST_FORBIDDEN_NAMES = [
  '.backups',
  'full-flash',
  'app-pre',
  'config.local.json',
  'platformio.local.ini',
  'firmware/.pio',
];
const HOST_PACKAGE_PREFIX = 'opencode-buddy-0.3.0-';
const KIT_PREFIX = 'opencode-buddy-provisioning-kit-0.3.0';
const DOCS_PREFIX = 'pilot-docs-0.3.0';

function scanTree(root, { kind, label }) {
  const scope = label ?? (relative(release, root) || basename(root));
  let files = 0;
  let bytes = 0;
  let kitBins = 0;
  const forbidden = [];
  const personal = [];
  const accepted = [];
  const macs = new Set();
  const emails = new Set();

  function walk(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      const rel = relative(root, path).split('\\').join('/');
      if (entry.isDirectory()) {
        if (HOST_FORBIDDEN_NAMES.some((name) => rel === name || rel.endsWith(`/${name}`))) forbidden.push(rel);
        if (kind === 'host' && (rel.endsWith('/.pio') || rel.endsWith('/.backups'))) forbidden.push(rel);
        walk(path);
        continue;
      }
      const stat = statSync(path);
      files += 1;
      bytes += stat.size;
      if (stat.size > 4 * 1024 * 1024) addFail(scope, `unexpected large file ${rel} (${stat.size} B)`);
      if (kind === 'host' && /\.(bin|elf|map)$/i.test(entry.name)) addFail(scope, `firmware/build artifact in host package: ${rel}`);
      if (kind === 'kit' && /\.bin$/i.test(entry.name)) {
        kitBins += 1;
        if (stat.size >= 4 * 1024 * 1024) addFail(scope, `full-flash-sized image in kit: ${rel} (${stat.size} B)`);
      }
      if (kind === 'docs' && /\.(bin|elf|map)$/i.test(entry.name)) addFail(scope, `binary in documentation: ${rel}`);
      const raw = readFileSync(path);
      const content = isText(raw) ? raw.toString('utf8') : '';
      // Scan raw bytes too: compiled images can embed build paths in strings
      // even when the file is binary. Text-only scanning would miss them.
      if (home !== '' && raw.includes(Buffer.from(home))) {
        const message = `${rel}: home path (binary or text)`;
        if (acknowledgeKitFirmwarePaths && kind === 'kit' && rel === 'firmware.bin') accepted.push(message);
        else personal.push(message);
      } else if (user.length >= 3 && raw.includes(Buffer.from(user))) {
        personal.push(`${rel}: user name (binary or text)`);
      }
      const rawLatin1 = raw.toString('latin1');
      for (const { re, label } of BUILD_PATH_PATTERNS) {
        if (re.test(rawLatin1)) {
          const message = `${rel}: ${label} (binary or text)`;
          if (acknowledgeKitFirmwarePaths && kind === 'kit' && rel === 'firmware.bin') accepted.push(message);
          else personal.push(message);
        }
      }
      if (content === '') continue;
      if (PRIVATE_KEY.test(content)) personal.push(`${rel}: private key`);
      for (const match of content.matchAll(MAC)) {
        if (!PLACEHOLDER_MACS.has(match[0].toLowerCase())) macs.add(match[0]);
      }
      if (!EMAIL_EXEMPT.test(rel)) {
        for (const match of content.matchAll(EMAIL)) emails.add(match[0]);
      }
    }
  }

  walk(root);
  for (const path of forbidden) addFail(scope, `forbidden path: ${path}`);
  for (const match of personal) addFail(scope, match);
  for (const match of accepted) acceptedRisks.push({ scope, message: match });
  for (const mac of macs) addFail(scope, `non-placeholder MAC address: ${mac}`);
  for (const email of emails) addFail(scope, `email address in a non-license file: ${email}`);
  if (kind === 'host' && kitBins !== 0) addFail(scope, 'host package contains .bin files');
  if (kind === 'kit') {
    const named = readdirSync(root).filter((name) => name.endsWith('.bin')).sort();
    const expected = ['boot_app0.bin', 'bootloader.bin', 'firmware.bin', 'partitions.bin'];
    if (named.join(',') !== expected.join(',')) {
      addFail(scope, `kit binaries are ${named.join(', ') || 'none'}; expected ${expected.join(', ')}`);
    }
  }
  if (findings.every((finding) => finding.scope !== scope)) {
    addPass(`${scope}: ${files} files, ${bytes} B, no unaccepted personal marker, backup or unexpected binary`);
  }
}

function extractArchive(archive, destination) {
  mkdirSync(destination, { recursive: true });
  if (archive.endsWith('.tar.gz')) {
    execFileSync('tar', ['-xzf', archive, '-C', destination], { stdio: 'pipe' });
  } else if (archive.endsWith('.zip')) {
    execFileSync('unzip', ['-q', archive, '-d', destination], { stdio: 'pipe' });
  } else {
    return null;
  }
  const entries = readdirSync(destination, { withFileTypes: true }).filter((entry) => entry.isDirectory());
  return entries.length === 1 ? join(destination, entries[0].name) : destination;
}

const entries = readdirSync(release, { withFileTypes: true });
const stages = entries
  .filter((entry) => entry.isDirectory() && (
    entry.name.startsWith(HOST_PACKAGE_PREFIX) ||
    entry.name.startsWith(KIT_PREFIX) ||
    entry.name.startsWith(DOCS_PREFIX)))
  .map((entry) => join(release, entry.name));
if (stages.length === 0) {
  console.error('no staged pilot trees found; build the packages first');
  process.exit(2);
}
for (const stage of stages) {
  const name = basename(stage);
  const kind = name.startsWith(KIT_PREFIX) ? 'kit' : name.startsWith(DOCS_PREFIX) ? 'docs' : 'host';
  scanTree(stage, { kind, label: name });
}

const archives = entries
  .filter((entry) => entry.isFile() && (
    (entry.name.startsWith(HOST_PACKAGE_PREFIX) || entry.name.startsWith(KIT_PREFIX) || entry.name.startsWith(DOCS_PREFIX)) &&
    (entry.name.endsWith('.tar.gz') || entry.name.endsWith('.zip'))))
  .map((entry) => join(release, entry.name));
const work = mkdtempSync(join(tmpdir(), 'buddy-audit-'));
try {
  for (const archive of archives) {
    const destination = join(work, basename(archive).replace(/[^A-Za-z0-9._-]/g, '_'));
    rmSync(destination, { recursive: true, force: true });
    const root = extractArchive(archive, destination);
    if (root !== null) {
      const name = basename(archive);
      const kind = name.startsWith(KIT_PREFIX) ? 'kit' : name.startsWith(DOCS_PREFIX) ? 'docs' : 'host';
      scanTree(root, { kind, label: `${name} (contents)` });
      addPass(`${name}: archive SHA-256 ${createHash('sha256').update(readFileSync(archive)).digest('hex')}`);
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

const report = {
  schema: 1,
  release,
  archiveCount: archives.length,
  stageCount: stages.length,
  passes,
  acceptedRisks,
  findings,
  ok: findings.length === 0,
};
const result = findings.length === 0
  ? (acceptedRisks.length === 0 ? 'RESULT PASS' : `RESULT PASS WITH ACCEPTED RISK (${acceptedRisks.length}, unresolved)`)
  : `RESULT FAIL (${findings.length} finding(s))`;
const text = [
  `OpenCode Buddy pilot distribution audit`,
  `release=${release}`,
  `stages=${stages.length} archives=${archives.length}`,
  '',
  ...passes.map((line) => `PASS ${line}`),
  ...acceptedRisks.map((risk) => `ACCEPTED-RISK ${risk.scope}: ${risk.message}`),
  ...findings.map((finding) => `FAIL ${finding.scope}: ${finding.message}`),
  '',
  result,
  acceptedRisks.length === 0 ? '' : 'The accepted risk is not a distribution approval; the Product Owner must decide.',
  '',
].join('\n');
console.log(text);
if (reportFile !== undefined) writeFileSync(resolve(reportFile), `${JSON.stringify(report, null, 2)}\n`);
process.exit(findings.length === 0 ? 0 : 1);
