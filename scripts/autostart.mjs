#!/usr/bin/env node
// Generates an optional user-scoped startup definition. It never enables,
// registers or starts a real service. Writing requires --apply and an explicit
// --output path; a later native installation step decides where to place it.
//
// Usage:
//   node scripts/autostart.mjs --platform linux --app-dir DIR
//   node scripts/autostart.mjs --platform linux --app-dir DIR --output FILE --apply
//   node scripts/autostart.mjs --platform win32 --app-dir DIR --output FILE --apply

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { linuxUnit, windowsStartupScript } from './lib/startup.mjs';

const args = process.argv.slice(2);
const valueOf = (flag) => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
};
const platform = valueOf('--platform') ?? process.platform;
const apply = args.includes('--apply');
const appDir = valueOf('--app-dir') ?? process.cwd();
const output = valueOf('--output');

if (platform !== 'linux' && platform !== 'win32') {
  console.error('--platform must be linux or win32');
  process.exit(2);
}
if (apply && output === undefined) {
  console.error('--apply requires --output FILE; no real service is registered');
  process.exit(2);
}

const content = platform === 'linux' ? linuxUnit(appDir) : windowsStartupScript(appDir);
if (!apply) {
  console.log(`# platform=${platform} app_dir=${appDir}`);
  console.log(content);
  console.log('# Dry-run: no startup file written and no service registered.');
  process.exit(0);
}
const target = resolve(output);
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, content);
console.log(`written: ${target}`);
console.log('Not enabled or started. Install/enable it only during the native acceptance step.');
