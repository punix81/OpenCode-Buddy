#!/usr/bin/env node
// Secure provisioning for a blank ESP32-C3 Super Mini.
//
// Default behaviour is a read-only dry-run. Writing requires --apply plus three
// independent confirmations: the board id twice, the manifest SHA-256 and the
// registered MAC. It never erases the whole flash and never touches NVS.
//
// This script is part of the pilot kit. It is not authorized to flash a board
// by itself: the Product Owner approves each board explicitly.
//
// Identity continuity: the chip and MAC are re-verified before EVERY operation
// (before every write and every read-back), and the manifest SHA-256 bound at
// registration time is checked before the first write. A board swap between
// two steps is therefore detected at the next step. esptool has no interactive
// multi-command session, and driving its Python API in-process would couple
// this kit to esptool internals; the per-step re-identification plus the
// cryptographic read-back is the practical equivalent. A device change *inside*
// a single esptool invocation cannot be detected from userspace, and this
// tool does not claim to protect against it.
//
// The fabrication record (see --records) tracks the board through registered,
// provisioning, verified, failed and recovery-required. It is updated after
// every step, so even a killed process leaves an accurate trace of the
// writes that started, succeeded and are uncertain.
//
// Usage:
//   node provision-esp32.mjs --kit . --verify-kit
//   node provision-esp32.mjs --kit . --board-id BUDDY-PILOT-01 --port /dev/ttyACM0 --register --apply-register
//   node provision-esp32.mjs --kit . --board-id BUDDY-PILOT-01 --port /dev/ttyACM0 --dry-run
//   node provision-esp32.mjs --kit . --board-id BUDDY-PILOT-01 --port /dev/ttyACM0 --apply \
//        --confirm-board BUDDY-PILOT-01 --confirm-manifest <sha256> --expect-mac <mac>

import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  confirmationErrors,
  isBlank,
  isProtectedMac,
  manifestDigest,
  parseFlashId,
  recordFileName,
  validateBoardId,
  validateManifest,
  verifyKit,
} from './lib/provisioning.mjs';

const args = process.argv.slice(2);
const has = (flag) => args.includes(flag);
const valueOf = (flag) => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
};

function help() {
  console.log(`OpenCode Buddy blank-board provisioning (pilot)

  --kit DIR                 Kit directory (default: current directory)
  --board-id ID             Manufacturing id, e.g. BUDDY-PILOT-01 (2-32 chars)
  --port PORT               Serial port (/dev/ttyACM0, COM7)
  --records DIR             Directory for board records (default: sibling of the kit)
  --register                Read chip/flash/MAC; dry-run unless --apply-register
  --apply-register          Write the board registration record
  --dry-run                 Verify everything and print the plan (default)
  --apply                   Write the four parts and verify the read-back
  --confirm-board ID        Repeat --board-id exactly
  --confirm-manifest SHA    Repeat the printed manifest SHA-256 exactly
  --expect-mac MAC          MAC read by --register; must match the live board
  --allow-nonblank          Allow a non-blank application region (reviewed reason)
  --verify-kit              Verify the kit and exit
  --esptool PATH            esptool.py or esptool executable
  --python PATH             Python interpreter for esptool.py (default: python3)
  --baud N                  Provisioning baud (default: 115200, no-stub)

No command erases the whole flash. NVS, app1, spiffs and coredump are never
written. A flash needs explicit approval for the exact board.`);
}

if (has('--help') || has('-h')) {
  help();
  process.exit(0);
}

const kit = resolve(valueOf('--kit') ?? '.');
const manifestPath = join(kit, 'manifest.json');
const boardId = valueOf('--board-id');
const port = valueOf('--port');
const recordsDir = resolve(valueOf('--records') ?? join(kit, '..', 'provisioning-records'));
const apply = has('--apply');
const register = has('--register');
const applyRegister = has('--apply-register');
const verifyOnly = has('--verify-kit');
const allowNonblank = has('--allow-nonblank');
const baud = valueOf('--baud') ?? '115200';

if (apply && register) {
  console.error('choose either --apply or --register, not both');
  process.exit(2);
}
if (applyRegister && !register) {
  console.error('--apply-register requires --register');
  process.exit(2);
}

if (!existsSync(manifestPath)) {
  console.error(`kit manifest not found at ${manifestPath}`);
  process.exit(2);
}
const manifestBytes = readFileSync(manifestPath);
const manifest = JSON.parse(manifestBytes.toString('utf8'));
const manifestSha256 = manifestDigest(manifestBytes);
const manifestErrors = validateManifest(manifest);
if (manifestErrors.length > 0) {
  console.error('kit manifest is invalid:');
  for (const error of manifestErrors) console.error(`  FAIL ${error}`);
  process.exit(1);
}
const verification = verifyKit(manifest, kit);
if (!verification.ok) {
  console.error('kit verification failed:');
  for (const error of verification.errors) console.error(`  FAIL ${error}`);
  process.exit(1);
}

console.log(`kit=${kit}`);
console.log(`manifest_sha256=${manifestSha256}`);
console.log(`distribution=${manifest.distributionVersion} firmware=${manifest.firmwareVersion} image=${manifest.image.sha256}`);
for (const part of verification.parts) {
  console.log(`OK ${part.name.padEnd(15)} ${part.offset} ${String(part.actualSize).padStart(7)} B ${part.actualSha256}`);
}
if (verifyOnly) {
  console.log('Kit is complete and matches the manifest. Nothing was opened or written.');
  process.exit(0);
}

function fail(message) {
  console.error(`FAIL ${message}`);
  process.exit(1);
}

function normalizeMac(value) {
  return value === undefined ? undefined : value.trim().toLowerCase();
}

// --- esptool resolution -----------------------------------------------------

function resolveEsptool() {
  const explicit = valueOf('--esptool') ?? process.env.ESPTOOL;
  if (explicit !== undefined && explicit !== '') {
    return {
      command: resolve(explicit),
      prefix: explicit.endsWith('.py') ? [valueOf('--python') ?? 'python3'] : [],
      module: undefined,
    };
  }
  const core = process.env.PLATFORMIO_CORE_DIR ?? join(homedir(), '.platformio');
  const bundled = join(core, 'packages', 'tool-esptoolpy', 'esptool.py');
  if (existsSync(bundled)) {
    return { command: bundled, prefix: [valueOf('--python') ?? 'python3'], module: undefined };
  }
  const inPath = spawnSync('esptool.py', ['version'], { encoding: 'utf8' });
  if (inPath.error === undefined) return { command: 'esptool.py', prefix: [], module: undefined };
  const python = valueOf('--python') ?? 'python3';
  const module = spawnSync(python, ['-c', 'import esptool'], { encoding: 'utf8' });
  if (module.status === 0) return { command: python, prefix: [python, '-m'], module: 'esptool' };
  return null;
}

let tool = null;
function requireTool() {
  if (tool === null) {
    tool = resolveEsptool();
    if (tool === null) {
      fail('esptool is not available. Pass --esptool PATH or install esptool 4.5+/5.x. The kit itself was verified.');
    }
  }
  return tool;
}

class ProvisionError extends Error {
  constructor(message, details) {
    super(message);
    this.name = 'ProvisionError';
    if (details !== undefined) this.details = details;
  }
}

const RECORD_STATUS = Object.freeze([
  'registered', // dry-run registration done; no flash authorized
  'provisioning', // a write sequence started and is in progress
  'verified', // every part was written and read back with matching SHA-256
  'failed', // stopped before any write started, or a pre-flight check failed
  'recovery-required', // stopped mid-sequence; the board may be partially flashed
]);

function toolCommand(extra) {
  const resolved = requireTool();
  const base = resolved.module !== undefined
    ? [...resolved.prefix, resolved.module, '--chip', 'esp32c3', '--no-stub']
    : [...resolved.prefix, resolved.command, '--chip', 'esp32c3', '--no-stub'];
  if (port !== undefined) base.push('--port', port, '--baud', baud);
  return [...base, ...extra];
}

function runTool(extra, { allowFailure = false } = {}) {
  const argv = toolCommand(extra);
  const result = spawnSync(argv[0], argv.slice(1), { encoding: 'utf8', timeout: 180000, windowsHide: true });
  if (result.error) {
    if (allowFailure) return result;
    throw new ProvisionError(`cannot start esptool: ${result.error.message}`);
  }
  if (result.status !== 0) {
    if (allowFailure) return result;
    const detail = `${result.stderr ?? ''}\n${result.stdout ?? ''}`.trim().split('\n').slice(-8).join('\n');
    throw new ProvisionError(`esptool exited with ${result.status}${detail === '' ? '' : `:\n${detail}`}`);
  }
  return result;
}

let toolVersion = null;
function detectVersion() {
  if (toolVersion !== null) return toolVersion;
  const resolved = requireTool();
  const argv = resolved.module !== undefined
    ? [...resolved.prefix.slice(1), resolved.module, 'version']
    : [...resolved.prefix.slice(1), resolved.command, 'version'];
  const result = spawnSync(resolved.prefix[0] ?? resolved.command, argv, { encoding: 'utf8', timeout: 30000 });
  const text = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  const match = /v(\d+)\.(\d+)\.(\d+)/.exec(text);
  toolVersion = match === null
    ? { major: 4, text: text.trim() || 'unknown' }
    : { major: Number(match[1]), text: `v${match[1]}.${match[2]}.${match[3]}` };
  return toolVersion;
}

function commands() {
  const version = detectVersion();
  return version.major >= 5
    ? { write: 'write-flash', read: 'read-flash', id: 'flash-id' }
    : { write: 'write_flash', read: 'read_flash', id: 'flash_id' };
}

// --- port safety ------------------------------------------------------------

function assertPortFree() {
  if (process.platform !== 'linux') return;
  const result = spawnSync('fuser', ['-s', port], { encoding: 'utf8' });
  if (result.error === undefined && result.status === 0) {
    throw new ProvisionError(`serial port ${port} is owned by another process. Stop the bridge or the other tool first; two processes must never share the port.`);
  }
}

// --- device identity --------------------------------------------------------

// Throws ProvisionError on any mismatch. The chip must be ESP32-C3, the flash
// must match the kit target, the MAC must be readable and must not be the
// protected development unit.
function identify() {
  assertPortFree();
  const result = runTool(['--before', 'default_reset', '--after', 'no-reset', commands().id]);
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
  const parsed = parseFlashId(output);
  if (parsed.chip === null) throw new ProvisionError(`could not read the chip identity on ${port}. Is the board connected and not owned by another process?`);
  if (parsed.chip.toUpperCase() !== 'ESP32-C3') throw new ProvisionError(`wrong chip ${parsed.chip}; this kit requires ESP32-C3`);
  if (parsed.flashSize !== manifest.target.flashSize) throw new ProvisionError(`wrong flash size ${parsed.flashSize ?? 'unknown'}; this kit requires ${manifest.target.flashSize}`);
  if (parsed.mac === null) throw new ProvisionError('could not read the MAC address; register the board only with a verified MAC');
  parsed.protected = isProtectedMac(parsed.mac);
  console.log(`board chip=${parsed.chip} flash=${parsed.flashSize} mac=${parsed.mac}${parsed.protected ? ' PROTECTED_DEVELOPMENT_UNIT' : ''}`);
  if (parsed.protected) {
    console.log('This is the protected development unit. Read-only identification is allowed; no write is permitted.');
  }
  return parsed;
}

// The MAC bound at registration time must still be the MAC on the port before
// EVERY operation. Throws ProvisionError otherwise.
function verifyIdentityContinuity(record) {
  const parsed = identify();
  if (normalizeMac(parsed.mac) !== normalizeMac(record.mac)) {
    throw new ProvisionError(`live MAC ${parsed.mac} does not match the registered board ${record.mac}`);
  }
  return parsed;
}

// Scans the records directory for another board id registered to the same MAC.
// Returns the other board id, or null.
function findRecordByMac(mac, dir, excludeBoardId) {
  if (!existsSync(dir)) return null;
  const normalized = normalizeMac(mac);
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    const otherId = name.slice(0, -'.json'.length);
    if (otherId === excludeBoardId) continue;
    try {
      const other = JSON.parse(readFileSync(join(dir, name), 'utf8'));
      if (normalizeMac(other.mac) === normalized) return otherId;
    } catch {
      // An unreadable record is reported by its own flow; it is not a reason to
      // stop the duplicate scan.
    }
  }
  return null;
}

// Manifest-consistency checks on the registration record: the record must
// describe the board this kit was built for (this exact manifest and image),
// not an earlier one.
function recordContinuityErrors(record) {
  if (record === null || typeof record !== 'object') {
    return ['register the board first (--register)'];
  }
  const errors = [];
  if (record.kitManifestSha256 !== manifestSha256) {
    errors.push(`the registration of ${boardId} was recorded for a different kit manifest SHA-256; re-register the board to bind it to this kit`);
  }
  if (record.firmwareSha256 !== manifest.image.sha256) {
    errors.push(`the registration of ${boardId} was recorded for a different firmware image; re-register the board to bind it to this firmware`);
  }
  const duplicate = findRecordByMac(record.mac, recordsDir, boardId);
  if (duplicate !== null) {
    errors.push(`the MAC of ${boardId} is registered as ${duplicate}; one board must never carry two manufacturing ids`);
  }
  return errors;
}

function writeRecord(record) {
  mkdirSync(recordsDir, { recursive: true });
  writeFileSync(recordPath(), `${JSON.stringify(record, null, 2)}\n`);
}

function readRegion(offset, size) {
  const work = mkdtempSync(join(process.env.BUDDY_TMPDIR ?? tmpdir(), 'buddy-provision-'));
  const file = join(work, 'region.bin');
  try {
    runTool(['--before', 'default_reset', '--after', 'no-reset', commands().read, offset, String(size), file]);
    const bytes = readFileSync(file);
    if (bytes.length !== size) throw new ProvisionError(`read-back ${offset} returned ${bytes.length} B, expected ${size} B`);
    return bytes;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function recordPath() {
  return join(recordsDir, recordFileName(boardId));
}

function loadRecord() {
  if (!validateBoardId(boardId)) return null;
  const path = recordPath();
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    fail(`board record ${path} is not valid JSON: ${error.message}`);
  }
}

function baseRecord(identity) {
  return {
    schema: 1,
    boardId,
    mac: identity.mac,
    chip: identity.chip,
    flashSize: identity.flashSize,
    kitManifestSha256: manifestSha256,
    distributionVersion: manifest.distributionVersion,
    firmwareVersion: manifest.firmwareVersion,
    firmwareSha256: manifest.image.sha256,
    registeredAt: new Date().toISOString(),
  };
}

// --- register ---------------------------------------------------------------

if (register) {
  if (!validateBoardId(boardId)) fail('--board-id is missing or invalid (2-32 chars: letters, digits, . _ -)');
  if (port === undefined) fail('--port is required to identify the board');
  let identity;
  try {
    identity = identify();
  } catch (error) {
    fail(error.message);
  }
  if (identity.protected && applyRegister) {
    fail('the connected board is the protected development unit. Registration and any write are refused; use a new board.');
  }
  const existing = loadRecord();
  if (existing !== null && normalizeMac(existing.mac) !== normalizeMac(identity.mac)) {
    fail(`board id ${boardId} is already registered to a different MAC. Use a new board id; never relabel a board.`);
  }
  // One board, one manufacturing id: never allow a second board id registered
  // to the same MAC.
  const duplicate = findRecordByMac(identity.mac, recordsDir, boardId);
  if (duplicate !== null) {
    fail(`the MAC of this board is already registered as ${duplicate}. One board must never carry two manufacturing ids.`);
  }
  const record = existing ?? baseRecord(identity);
  if (existing !== null && existing.kitManifestSha256 !== manifestSha256) {
    // Re-binding this board to the current kit is an explicit act: the kit
    // manifest changed, so the earlier binding is recorded for audit.
    record.previousKitManifestSha256 = existing.kitManifestSha256;
    record.kitManifestSha256 = manifestSha256;
    record.distributionVersion = manifest.distributionVersion;
    record.firmwareVersion = manifest.firmwareVersion;
    record.firmwareSha256 = manifest.image.sha256;
    record.reRegisteredAt = new Date().toISOString();
  }
  record.lastSeenAt = new Date().toISOString();
  record.status = existing?.status === 'verified' ? 'verified' : 'registered';
  if (!applyRegister) {
    console.log('DRY-RUN registration; nothing written. Re-run with --apply-register to record this board.');
    console.log(JSON.stringify(record, null, 2));
    process.exit(0);
  }
  writeRecord(record);
  console.log(`registered ${boardId} at ${recordPath()}`);
  console.log('No flash was written. Approve the dry-run before using --apply.');
  process.exit(0);
}

// --- dry-run ----------------------------------------------------------------

if (!apply) {
  if (boardId !== undefined && !validateBoardId(boardId)) fail('--board-id is invalid');
  console.log('');
  console.log('FLASH PLAN (nothing written):');
  for (const part of manifest.parts) {
    console.log(`  ${part.offset.padEnd(7)} ${part.name.padEnd(15)} ${part.file.padEnd(17)} ${String(part.size).padStart(7)} B ${part.sha256}`);
  }
  console.log('  NVS 0x9000 is never written; app1/spiffs/coredump are never written.');
  if (resolveEsptool() !== null) {
    console.log(`  tool=${detectVersion().text} write=${commands().write} no-stub=true no-compress=true baud=${baud}`);
  } else {
    console.log('  esptool not found: the plan is shown but device identification cannot run.');
  }
  if (port !== undefined) {
    let identity;
    try {
      identity = identify();
    } catch (error) {
      fail(error.message);
    }
    const app = manifest.parts.find((part) => part.name === 'application');
    let current;
    try {
      current = readRegion(app.offset, app.size);
    } catch (error) {
      fail(error.message);
    }
    const currentSha = createHash('sha256').update(current).digest('hex');
    console.log(`current application region sha256=${currentSha} blank=${isBlank(current)}`);
    if (!isBlank(current) && !allowNonblank) {
      console.log('NOTE the application region is not blank; --apply would refuse it without --allow-nonblank.');
    }
    const existing = loadRecord();
    console.log(`registered=${existing === null ? 'no' : normalizeMac(existing.mac) === normalizeMac(identity.mac) ? 'yes' : 'MAC MISMATCH'}`);
  } else {
    console.log('No --port: device identification skipped. Use --register first.');
  }
  console.log('');
  console.log('A flash requires explicit Product Owner approval for this exact board.');
  process.exit(0);
}

// --- apply ------------------------------------------------------------------

if (!validateBoardId(boardId)) fail('--apply requires a valid --board-id');
if (port === undefined) fail('--apply requires --port');
const record = loadRecord();
const continuityErrors = recordContinuityErrors(record);
const confirmations = [
  ...confirmationErrors({
    boardId,
    confirmBoard: valueOf('--confirm-board'),
    manifestSha256,
    confirmManifest: valueOf('--confirm-manifest'),
    expectMac: normalizeMac(valueOf('--expect-mac')),
    record,
  }),
  ...continuityErrors,
];
if (confirmations.length > 0) {
  for (const error of confirmations) console.error(`FAIL ${error}`);
  console.error('Nothing was written. Run --register and the dry-run first.');
  process.exit(1);
}

// Persist the provisioning state after every step so even a killed process
// leaves an accurate trace of attempted, confirmed and uncertain writes.
const startedAt = new Date().toISOString();
const written = [];
const persistProgress = (status, extra = {}) => {
  try {
    writeRecord({
      ...record,
      ...extra,
      startedAt,
      updatedAt: new Date().toISOString(),
      status,
      esptool: toolVersion?.text ?? null,
      baud,
      parts: written,
    });
  } catch (error) {
    console.error(`could not write the progress record: ${error.message}`);
  }
};

try {
  const identity = verifyIdentityContinuity(record);
  if (identity.protected) {
    throw new ProvisionError('the connected board is the protected development unit. This kit never writes that board; use a new board.');
  }
  const appPart = manifest.parts.find((part) => part.name === 'application');
  const currentApp = readRegion(appPart.offset, appPart.size);
  const currentAppSha256 = createHash('sha256').update(currentApp).digest('hex');
  console.log(`original application region sha256=${currentAppSha256} blank=${isBlank(currentApp)}`);
  if (!isBlank(currentApp) && !allowNonblank) {
    throw new ProvisionError('the application region is not blank. This kit is for a new board; use --allow-nonblank only after a reviewed reason.');
  }
  persistProgress('provisioning', { originalApplicationSha256: currentAppSha256 });

  console.log('');
  console.log(`APPROVED WRITE board=${boardId} mac=${identity.mac} manifest=${manifestSha256}`);
  for (const part of manifest.parts) {
    // Re-verify before every write: the board may have been swapped since the
    // previous step.
    verifyIdentityContinuity(record);
    console.log(`write ${part.offset} ${part.file}`);
    const entry = { name: part.name, offset: part.offset, file: part.file, sha256: part.sha256, size: part.size, attempted: true, verified: false, state: 'uncertain' };
    written.push(entry);
    persistProgress('provisioning', { originalApplicationSha256: currentAppSha256 });
    runTool([
      '--before', 'default_reset', '--after', 'no-reset',
      commands().write,
      '--flash_mode', manifest.toolchain.flashMode,
      '--flash_freq', manifest.toolchain.flashFrequency,
      '--flash_size', manifest.target.flashSize,
      '--no-compress',
      part.offset,
      join(kit, part.file),
    ]);
    entry.state = 'written';
    persistProgress('provisioning', { originalApplicationSha256: currentAppSha256 });
  }
  for (const part of written) {
    console.log(`verify ${part.offset} ${part.name}`);
    verifyIdentityContinuity(record);
    const bytes = readRegion(part.offset, part.size);
    const digest = createHash('sha256').update(bytes).digest('hex');
    if (digest !== part.sha256) {
      throw new ProvisionError(`${part.name} read-back mismatch: ${digest} != ${part.sha256}`);
    }
    part.readBackSha256 = digest;
    part.verified = true;
    part.state = 'verified';
    persistProgress('provisioning', { originalApplicationSha256: currentAppSha256 });
  }
  // Final check: the board must still answer AND present the registered MAC
  // before the record is marked verified. This one invocation also performs the
  // watchdog reset that reboots the freshly provisioned board.
  const finalId = runTool(['--before', 'default_reset', '--after', 'hard_reset', commands().id]);
  const finalParsed = parseFlashId(`${finalId.stdout ?? ''}\n${finalId.stderr ?? ''}`);
  if (finalParsed.mac === null || normalizeMac(finalParsed.mac) !== normalizeMac(record.mac)) {
    throw new ProvisionError(`live MAC ${finalParsed.mac ?? 'unknown'} does not match the registered board ${record.mac} after the write sequence`);
  }
  const completed = {
    ...record,
    startedAt,
    completedAt: new Date().toISOString(),
    status: 'verified',
    esptool: detectVersion().text,
    baud,
    originalApplicationSha256: currentAppSha256,
    parts: written,
  };
  writeRecord(completed);
  console.log('');
  console.log(`VERIFIED ${boardId}: four parts written and read back.`);
  console.log(`record=${recordPath()}`);
  console.log('Disconnect/reconnect the board and complete the manufacturing checklist. No NVS was touched.');
} catch (error) {
  const status = written.length === 0 ? 'failed' : 'recovery-required';
  for (const part of written) {
    if (part.verified) part.state = 'verified';
    else if (part.attempted) part.state = 'uncertain';
    else part.state = 'pending';
  }
  const detail = error instanceof Error ? error.message : String(error);
  const failed = {
    ...record,
    startedAt,
    completedAt: new Date().toISOString(),
    status,
    esptool: toolVersion?.text ?? null,
    baud,
    parts: written,
    error: detail,
  };
  try {
    writeRecord(failed);
  } catch (writeError) {
    console.error(`could not write the failure record: ${writeError.message}`);
  }
  fail(`${detail}\nstatus=${status}; record=${recordPath()}\n${status === 'recovery-required'
    ? 'Some writes may have reached the board; do not retry blindly. Inspect the record and re-verify with --dry-run before any further operation.'
    : 'No part was written.'}`);
}
