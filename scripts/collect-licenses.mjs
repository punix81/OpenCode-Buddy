#!/usr/bin/env node
// Collects the license texts of the runtime node_modules tree into a
// distribution folder. It reads package.json files and copies the license
// files that the packages already ship; it never downloads anything.
//
// Usage:
//   node scripts/collect-licenses.mjs --app release/<stage>/app --out release/<stage>/THIRD_PARTY_LICENSES
//   node scripts/collect-licenses.mjs ... --strict   # fail on an unknown license
//
// A package with a declared SPDX identifier but no license file is recorded in
// INDEX.json with licenseText=false. The CycloneDX SBOM remains the machine
// readable inventory; this folder keeps the human-readable notices.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const args = process.argv.slice(2);
const valueOf = (flag) => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
};
const app = resolve(valueOf('--app') ?? '');
const out = resolve(valueOf('--out') ?? '');
const strict = args.includes('--strict');
if (!existsSync(app) || !existsSync(join(app, 'bridge', 'node_modules'))) {
  console.error('--app must point to a staged app tree containing bridge/node_modules');
  process.exit(2);
}
if (out === '') {
  console.error('--out is required');
  process.exit(2);
}

const LICENSE_NAMES = /^(licen[cs]e|copying|notice|copyright)([-._].*)?$/i;

function sanitize(name) {
  return name.replace(/^@/, '').replace(/[\\/]/g, '__').replace(/[^A-Za-z0-9._-]/g, '_');
}

function licenseFiles(directory) {
  return readdirSync(directory)
    .filter((name) => LICENSE_NAMES.test(name) && statSync(join(directory, name)).isFile())
    .sort();
}

const packages = new Map();
function walk(directory) {
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch {
    return;
  }
  const packageJson = join(directory, 'package.json');
  if (existsSync(packageJson)) {
    try {
      const pkg = JSON.parse(readFileSync(packageJson, 'utf8'));
      if (typeof pkg.name === 'string' && typeof pkg.version === 'string') {
        const key = `${pkg.name}@${pkg.version}`;
        if (!packages.has(key)) {
          packages.set(key, {
            name: pkg.name,
            version: pkg.version,
            license: typeof pkg.license === 'string' ? pkg.license : (pkg.license?.type ?? null),
            directory,
            files: licenseFiles(directory),
          });
        }
      }
    } catch {
      // A malformed package.json is a packaging error, not a silent skip.
      console.warn(`WARN cannot read ${packageJson}`);
    }
  }
  for (const entry of entries) {
    if (entry.isDirectory() && entry.name !== '.bin') walk(join(directory, entry.name));
  }
}

walk(join(app, 'bridge', 'node_modules'));

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const index = [];
let warnings = 0;
for (const key of [...packages.keys()].sort((left, right) => left.localeCompare(right))) {
  const pkg = packages.get(key);
  const target = join(out, sanitize(key));
  mkdirSync(target, { recursive: true });
  for (const file of pkg.files) copyFileSync(join(pkg.directory, file), join(target, file));
  const hasText = pkg.files.length > 0;
  if (!hasText && pkg.license === null) {
    warnings += 1;
    console.warn(`WARN ${key} has neither a license file nor a declared license`);
  } else if (!hasText) {
    warnings += 1;
    console.warn(`WARN ${key} declares ${pkg.license} but ships no license text`);
  }
  index.push({
    package: pkg.name,
    version: pkg.version,
    license: pkg.license,
    licenseText: hasText,
    files: pkg.files.map((file) => relative(out, join(target, file)).split('\\').join('/')),
  });
}

writeFileSync(join(out, 'INDEX.json'), `${JSON.stringify({ schema: 1, packageCount: index.length, packages: index }, null, 2)}\n`);
const rows = index.map((entry) => `| ${entry.package} | ${entry.version} | ${entry.license ?? 'UNKNOWN'} | ${entry.licenseText ? 'yes' : 'no'} |`);
writeFileSync(
  join(out, 'INDEX.md'),
  `# Third-party license texts\n\nGenerated from the packaged runtime tree. ${index.length} packages.\n\n` +
    `| Package | Version | Declared license | Text included |\n| --- | --- | --- | --- |\n${rows.join('\n')}\n`,
);
console.log(`license packages=${index.length} warnings=${warnings}`);
console.log(`out=${out}`);
if (strict && warnings > 0) process.exit(1);
