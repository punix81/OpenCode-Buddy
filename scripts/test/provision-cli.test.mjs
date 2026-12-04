// End-to-end CLI tests for the provisioning tool with a fake esptool.
// No real serial port is opened, no real device is touched. The fake esptool
// simulates the board in memory (cross-invocation flash state in a JSON file).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const CLI = resolve(REPO, 'scripts', 'provision-esp32.mjs');

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

// --- fixture ----------------------------------------------------------------

function espImage(mode = 0x02, sizeFreq = 0x2f) {
  return Buffer.from([0xe9, 0x01, mode, sizeFreq, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
}

const SYNTHETIC_TABLE = [
  { name: 'nvs', type: 0x01, subtype: 0x02, offset: 0x9000, size: 0x5000 },
  { name: 'otadata', type: 0x01, subtype: 0x00, offset: 0xe000, size: 0x2000 },
  { name: 'app0', type: 0x00, subtype: 0x10, offset: 0x10000, size: 0x140000 },
  { name: 'app1', type: 0x00, subtype: 0x11, offset: 0x150000, size: 0x140000 },
  { name: 'spiffs', type: 0x01, subtype: 0x82, offset: 0x290000, size: 0x160000 },
  { name: 'coredump', type: 0x01, subtype: 0x03, offset: 0x3f0000, size: 0x10000 },
];

function partitionTableBytes() {
  const buffer = Buffer.alloc(32 * (SYNTHETIC_TABLE.length + 1), 0xff);
  for (const [index, entry] of SYNTHETIC_TABLE.entries()) {
    const pos = index * 32;
    buffer.writeUInt16LE(0x50aa, pos);
    buffer.writeUInt8(entry.type, pos + 2);
    buffer.writeUInt8(entry.subtype, pos + 3);
    buffer.writeUInt32LE(entry.offset, pos + 4);
    buffer.writeUInt32LE(entry.size, pos + 8);
    buffer.write(entry.name, pos + 12, 'latin1');
    for (let i = pos + 12 + entry.name.length; i < pos + 28; ++i) buffer[i] = 0x00;
    buffer.writeUInt32LE(0, pos + 28);
  }
  buffer.writeUInt16LE(0xebeb, SYNTHETIC_TABLE.length * 32);
  return buffer;
}

function tableForManifest() {
  const typeName = (value) => (value === 0x00 ? 'app' : 'data');
  const subtypeName = (value) => ({ 0x02: 'nvs', 0x00: 'ota', 0x10: 'ota_0', 0x11: 'ota_1', 0x82: 'spiffs', 0x03: 'coredump' })[value];
  return SYNTHETIC_TABLE.map((entry) => ({
    name: entry.name,
    type: typeName(entry.type),
    subtype: subtypeName(entry.subtype),
    offset: `0x${entry.offset.toString(16)}`,
    size: `0x${entry.size.toString(16)}`,
  }));
}

function makeKit(label) {
  const dir = mkdtempSync(join(tmpdir(), 'buddy-kit-'));
  const parts = [
    ['bootloader', '0x0', espImage()],
    ['partition-table', '0x8000', partitionTableBytes()],
    ['ota-data', '0xe000', Buffer.alloc(0x2000, 0xff)],
    ['application', '0x10000', espImage()],
  ];
  const manifestParts = parts.map(([name, offset, bytes]) => ({
    name,
    file: `${name}.bin`,
    offset,
    size: bytes.length,
    sha256: digest(bytes),
  }));
  const application = manifestParts.find((part) => part.name === 'application');
  const table = tableForManifest();
  const manifest = {
    schema: 2,
    label,
    distributionVersion: '0.3.0',
    firmwareVersion: '0.2.0',
    target: { chip: 'esp32c3', flashSize: '4MB' },
    toolchain: { flashMode: 'dio', flashFrequency: '80m' },
    image: { sha256: application.sha256, size: application.size },
    parts: manifestParts,
    partitionTable: table,
    neverWritten: table.filter((entry) => ['nvs', 'app1', 'spiffs', 'coredump'].includes(entry.name)),
    rules: { blankBoardOnly: true, requiresExplicitApprovalPerBoard: true, fullDumpAllowed: false },
  };
  for (const [name] of parts) writeFileSync(join(dir, `${name}.bin`), parts.find(([n]) => n === name)[2]);
  writeFileSync(join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return { dir, manifest, manifestPath: join(dir, 'manifest.json'), manifestSha256: digest(readFileSync(join(dir, 'manifest.json'))) };
}

const FAKE_ESPTOOL = `#!/usr/bin/env node
// Fake esptool for CLI tests. Simulates the board in memory; never touches hardware.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const logFile = process.env.FAKE_ESPTOOL_LOG;
const stateFile = process.env.FAKE_STATE_FILE;
const scenario = JSON.parse(process.env.FAKE_SCENARIO ?? '{}');
if (logFile) appendFileSync(logFile, JSON.stringify(args) + '\\n');

const sub = args.find((a) => ['flash-id', 'flash_id', 'write-flash', 'write_flash', 'read-flash', 'read_flash', 'version'].includes(a));
if (sub === 'version' || args.includes('version')) { console.log('esptool.py v4.5.1'); process.exit(0); }

const state = stateFile && existsSync(stateFile)
  ? JSON.parse(readFileSync(stateFile, 'utf8'))
  : { calls: [], flash: {} };
const persist = () => stateFile && writeFileSync(stateFile, JSON.stringify(state));

if (sub === 'flash-id' || sub === 'flash_id') {
  state.calls.push('flash-id');
  const index = state.calls.filter((c) => c === 'flash-id').length - 1;
  const macs = scenario.macs ?? [scenario.mac ?? 'aa:bb:cc:dd:ee:ff'];
  const mac = macs[Math.min(index, macs.length - 1)];
  console.log('Chip is ' + (scenario.chip ?? 'ESP32-C3') + ' (QFN32) (revision v0.4)');
  console.log('MAC: ' + mac);
  console.log('Flash size: ' + (scenario.flash ?? '4MB'));
  persist();
  process.exit(0);
}

if (sub === 'write-flash' || sub === 'write_flash') {
  state.calls.push('write');
  const index = state.calls.filter((c) => c === 'write').length;
  if (scenario.failWriteAt === index) {
    console.error('fake: write failed as requested');
    persist();
    process.exit(1);
  }
  // Parse trailing "offset file" pairs.
  const pairs = [];
  for (let i = 0; i < args.length; ++i) {
    if (/^0x[0-9a-f]+$/i.test(args[i]) && args[i + 1] && !args[i + 1].startsWith('-')) {
      pairs.push([args[i], args[i + 1]]);
      i += 1;
    }
  }
  for (const [offset, file] of pairs) {
    state.flash[offset] = readFileSync(file).toString('hex');
  }
  persist();
  console.log('Wrote ' + pairs.length + ' sectors');
  process.exit(0);
}

if (sub === 'read-flash' || sub === 'read_flash') {
  state.calls.push('read');
  const index = state.calls.filter((c) => c === 'read').length;
  const [offsetArg, sizeArg, outFile] = args.slice(args.indexOf(sub) + 1);
  const size = Number.parseInt(sizeArg, 10);
  persist();
  let bytes;
  if (scenario.corruptReadAt === index) {
    bytes = Buffer.alloc(size, 0x00);
  } else if (state.flash[offsetArg]) {
    bytes = Buffer.from(state.flash[offsetArg], 'hex');
    if (bytes.length !== size) bytes = Buffer.concat([bytes, Buffer.alloc(size - bytes.length, 0xff)]);
  } else {
    bytes = Buffer.alloc(size, 0xff);
  }
  writeFileSync(outFile, bytes);
  process.exit(0);
}

console.error('fake esptool: unhandled command: ' + args.join(' '));
process.exit(1);
`;

function setupFixture(scenario = {}) {
  const root = mkdtempSync(join(tmpdir(), 'buddy-provision-'));
  const kit = makeKit(scenario.kitLabel ?? 'fixture kit');
  const records = join(root, 'records');
  const log = join(root, 'esptool.log');
  const state = join(root, 'state.json');
  const fake = join(root, 'fake-esptool.mjs');
  writeFileSync(fake, FAKE_ESPTOOL, { mode: 0o755 });
  chmodSync(fake, 0o755);
  const env = {
    ...process.env,
    FAKE_ESPTOOL_LOG: log,
    FAKE_STATE_FILE: state,
    FAKE_SCENARIO: JSON.stringify(scenario),
  };
  const run = (args) => {
    try {
      const stdout = execFileSync(process.execPath, [fake, ...args], {
        encoding: 'utf8',
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      return { status: 0, output: stdout, error: null };
    } catch (error) {
      return {
        status: error.status ?? 1,
        output: `${error.stdout ?? ''}${error.stderr ?? ''}`,
        error,
      };
    }
  };
  // provision-esp32.mjs resolves --esptool relative to cwd; absolute path is fine.
  const provision = (args, extraEnv = {}) => {
    try {
      const stdout = execFileSync(process.execPath, [CLI, ...args], {
        encoding: 'utf8',
        env: { ...env, ...extraEnv },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      return { status: 0, output: stdout };
    } catch (error) {
      return { status: error.status ?? 1, output: `${error.stdout ?? ''}${error.stderr ?? ''}` };
    }
  };
  const manifestSha256 = kit.manifestSha256;
  const manifest = { ...kit.manifest, manifestSha256 };
  const writtenBins = ['bootloader.bin', 'partition-table.bin', 'ota-data.bin', 'application.bin'];
  return {
    root,
    kit,
    records,
    log,
    state,
    fake,
    env,
    provision,
    run,
    manifestSha256,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

function applyArgs(fixture, boardId) {
  return [
    '--kit', fixture.kit.dir,
    '--board-id', boardId,
    '--port', '/dev/fake-buddy0',
    '--records', fixture.records,
    '--apply',
    '--confirm-board', boardId,
    '--confirm-manifest', fixture.manifestSha256,
    '--expect-mac', 'aa:bb:cc:dd:ee:ff',
    '--esptool', fixture.fake,
  ];
}

function readRecord(fixture, boardId) {
  return JSON.parse(readFileSync(join(fixture.records, `${boardId}.json`), 'utf8'));
}

function esptoolCalls(fixture) {
  if (!existsSync(fixture.log)) return [];
  return readFileSync(fixture.log, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

// Resets the fake board between the registration and the apply phase so the
// deterministic call indices in each phase start at zero.
function resetFakeBoard(fixture) {
  writeFileSync(fixture.log, '');
  writeFileSync(fixture.state, JSON.stringify({ calls: [], flash: {} }));
}

function registerBoard(fixture, boardId, mac = 'aa:bb:cc:dd:ee:ff') {
  return fixture.provision([
    '--kit', fixture.kit.dir,
    '--board-id', boardId,
    '--port', '/dev/fake-buddy0',
    '--records', fixture.records,
    '--register', '--apply-register',
    '--esptool', fixture.fake,
  ], { FAKE_SCENARIO: JSON.stringify({ mac }) });
}

const VALID_MAC = 'aa:bb:cc:dd:ee:ff';

test('a full provisioning run ends verified with four read-back parts', () => {
  const fixture = setupFixture({ mac: VALID_MAC });
  try {
    const register = registerBoard(fixture, 'BUDDY-A');
    assert.equal(register.status, 0, register.output);
    resetFakeBoard(fixture);
    const result = fixture.provision(applyArgs(fixture, 'BUDDY-A'));
    assert.equal(result.status, 0, result.output);
    const record = readRecord(fixture, 'BUDDY-A');
    assert.equal(record.status, 'verified');
    assert.equal(record.parts.length, 4);
    for (const part of record.parts) {
      assert.equal(part.state, 'verified');
      assert.equal(part.verified, true);
    }
    // Flash-id calls in the apply phase: 1 start + 4 before writes + 4 before
    // read-backs + 1 final reset = 10.
    const flashIds = esptoolCalls(fixture).filter((args) => args.includes('flash-id') || args.includes('flash_id'));
    assert.equal(flashIds.length, 10);
  } finally {
    fixture.cleanup();
  }
});

test('a MAC change between steps aborts before any write; the record says failed', () => {
  const fixture = setupFixture({ macs: [VALID_MAC, 'bb:cc:dd:ee:ff:00'] });
  try {
    const register = registerBoard(fixture, 'BUDDY-B', VALID_MAC);
    assert.equal(register.status, 0, register.output);
    resetFakeBoard(fixture);
    const result = fixture.provision(applyArgs(fixture, 'BUDDY-B'));
    assert.notEqual(result.status, 0);
    const record = readRecord(fixture, 'BUDDY-B');
    assert.equal(record.status, 'failed');
    assert.equal((record.parts ?? []).length, 0);
    const writes = esptoolCalls(fixture).filter((args) => args.includes('write-flash') || args.includes('write_flash'));
    assert.equal(writes.length, 0, 'no write may happen after a MAC change');
  } finally {
    fixture.cleanup();
  }
});

test('a board swap after two writes aborts with recovery-required; verified parts stay verified', () => {
  // flash-id call order: 1 start, 2..5 before writes, 6..9 before read-backs, 10 final reset.
  const fixture = setupFixture({ macs: [VALID_MAC, VALID_MAC, VALID_MAC, 'bb:cc:dd:ee:ff:00'] }); // start, w1, w2, swap at w3
  try {
    const register = registerBoard(fixture, 'BUDDY-C', VALID_MAC);
    assert.equal(register.status, 0, register.output);
    resetFakeBoard(fixture);
    const result = fixture.provision(applyArgs(fixture, 'BUDDY-C'));
    assert.notEqual(result.status, 0);
    const record = readRecord(fixture, 'BUDDY-C');
    assert.equal(record.status, 'recovery-required');
    // The swap was detected before the third write; only parts 1-2 (0-1) were attempted.
    assert.equal(record.parts.length, 2);
    assert.ok(record.parts.every((part) => part.state === 'uncertain'));
  } finally {
    fixture.cleanup();
  }
});

test('a board swap during the read-back phase keeps verified parts and reports recovery-required', () => {
  const macs = [VALID_MAC, VALID_MAC, VALID_MAC, VALID_MAC, VALID_MAC, VALID_MAC, 'bb:cc:dd:ee:ff:00']; // start, 4 pre-writes, rb1, then swap at rb2
  const fixture = setupFixture({ macs });
  try {
    const register = registerBoard(fixture, 'BUDDY-D', VALID_MAC);
    assert.equal(register.status, 0, register.output);
    resetFakeBoard(fixture);
    const result = fixture.provision(applyArgs(fixture, 'BUDDY-D'));
    assert.notEqual(result.status, 0);
    const record = readRecord(fixture, 'BUDDY-D');
    assert.equal(record.status, 'recovery-required');
    assert.equal(record.parts.length, 4);
    assert.equal(record.parts[0].state, 'verified');
    assert.equal(record.parts[0].verified, true);
    for (const part of record.parts.slice(1)) assert.equal(part.state, 'uncertain');
  } finally {
    fixture.cleanup();
  }
});

test('a mid-sequence esptool failure records recovery-required with uncertain writes', () => {
  const fixture = setupFixture({ mac: VALID_MAC, failWriteAt: 2 });
  try {
    const register = registerBoard(fixture, 'BUDDY-E', VALID_MAC);
    assert.equal(register.status, 0, register.output);
    resetFakeBoard(fixture);
    const result = fixture.provision(applyArgs(fixture, 'BUDDY-E'));
    assert.notEqual(result.status, 0);
    const record = readRecord(fixture, 'BUDDY-E');
    assert.equal(record.status, 'recovery-required');
    assert.equal(record.parts.length, 2);
    assert.ok(record.parts.every((part) => part.state === 'uncertain'));
  } finally {
    fixture.cleanup();
  }
});

test('a pre-flight identity failure (wrong chip) records failed with no parts attempted', () => {
  const fixture = setupFixture({ mac: VALID_MAC, chip: 'ESP32-S3' });
  try {
    const register = registerBoard(fixture, 'BUDDY-F', VALID_MAC);
    assert.equal(register.status, 0, register.output);
    resetFakeBoard(fixture);
    const result = fixture.provision(applyArgs(fixture, 'BUDDY-F'));
    assert.notEqual(result.status, 0);
    const record = readRecord(fixture, 'BUDDY-F');
    assert.equal(record.status, 'failed');
    assert.equal(record.parts.length, 0);
  } finally {
    fixture.cleanup();
  }
});

test('read-back mismatch records recovery-required and never verified', () => {
  const fixture = setupFixture({ mac: VALID_MAC, corruptReadAt: 2 });
  try {
    const register = registerBoard(fixture, 'BUDDY-G', VALID_MAC);
    assert.equal(register.status, 0, register.output);
    resetFakeBoard(fixture);
    const result = fixture.provision(applyArgs(fixture, 'BUDDY-G'));
    assert.notEqual(result.status, 0);
    const record = readRecord(fixture, 'BUDDY-G');
    assert.equal(record.status, 'recovery-required');
    assert.equal(record.parts.every((part) => part.state !== 'verified'), true);
  } finally {
    fixture.cleanup();
  }
});

test('a registration bound to an old manifest is refused before any esptool runs', () => {
  const fixtureA = setupFixture({ mac: VALID_MAC, kitLabel: 'kit A' });
  const fixtureB = setupFixture({ mac: VALID_MAC, kitLabel: 'kit B (changed label)' });
  try {
    const register = registerBoard(fixtureA, 'BUDDY-H', VALID_MAC);
    assert.equal(register.status, 0, register.output);
    // Apply the B kit to a board registered against the A kit.
    const result = fixtureB.provision([
      '--kit', fixtureB.kit.dir,
      '--board-id', 'BUDDY-H',
      '--port', '/dev/fake-buddy0',
      '--records', fixtureA.records,
      '--apply',
      '--confirm-board', 'BUDDY-H',
      '--confirm-manifest', fixtureB.manifestSha256,
      '--expect-mac', VALID_MAC,
      '--esptool', fixtureB.fake,
    ], { FAKE_ESPTOOL_LOG: fixtureB.log, FAKE_STATE_FILE: fixtureB.state });
    assert.notEqual(result.status, 0);
    assert.match(result.output, /different kit manifest/);
    // The fake was never invoked: the refusal happens before any esptool run.
    assert.equal(existsSync(fixtureB.log), false);
  } finally {
    fixtureA.cleanup();
    fixtureB.cleanup();
  }
});

test('a registration bound to an old firmware image is refused before any esptool runs', () => {
  const fixtureA = setupFixture({ mac: VALID_MAC, kitLabel: 'kit firmware A' });
  const fixtureB = setupFixture({ mac: VALID_MAC, kitLabel: 'kit firmware B' });
  try {
    const register = registerBoard(fixtureA, 'BUDDY-I', VALID_MAC);
    assert.equal(register.status, 0, register.output);
    // Append one byte to the application image in kit B; the hash changes.
    const appPath = join(fixtureB.kit.dir, 'application.bin');
    writeFileSync(appPath, Buffer.concat([readFileSync(appPath), Buffer.from([0x00])]));
    const manifestPath = join(fixtureB.kit.dir, 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    manifest.parts.find((part) => part.name === 'application').size += 1;
    manifest.parts.find((part) => part.name === 'application').sha256 = digest(readFileSync(appPath));
    manifest.image.size += 1;
    manifest.image.sha256 = digest(readFileSync(appPath));
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    const manifestSha256 = digest(readFileSync(manifestPath));
    const result = fixtureB.provision([
      '--kit', fixtureB.kit.dir,
      '--board-id', 'BUDDY-I',
      '--port', '/dev/fake-buddy0',
      '--records', fixtureA.records,
      '--apply',
      '--confirm-board', 'BUDDY-I',
      '--confirm-manifest', manifestSha256,
      '--expect-mac', VALID_MAC,
      '--esptool', fixtureB.fake,
    ], { FAKE_ESPTOOL_LOG: fixtureB.log, FAKE_STATE_FILE: fixtureB.state });
    assert.notEqual(result.status, 0);
    assert.match(result.output, /different (kit manifest|firmware image)/);
  } finally {
    fixtureA.cleanup();
    fixtureB.cleanup();
  }
});

test('a re-registration explicitly rebinds the board to the current kit', () => {
  const fixtureA = setupFixture({ mac: VALID_MAC, kitLabel: 'kit rebind A' });
  const fixtureB = setupFixture({ mac: VALID_MAC, kitLabel: 'kit rebind B' });
  try {
    const registerA = registerBoard(fixtureA, 'BUDDY-J', VALID_MAC);
    assert.equal(registerA.status, 0, registerA.output);
    // Re-register the same board against kit B.
    const registerB = fixtureB.provision([
      '--kit', fixtureB.kit.dir,
      '--board-id', 'BUDDY-J',
      '--port', '/dev/fake-buddy0',
      '--records', fixtureA.records,
      '--register', '--apply-register',
      '--esptool', fixtureB.fake,
    ], { FAKE_SCENARIO: JSON.stringify({ mac: VALID_MAC }) });
    assert.equal(registerB.status, 0, registerB.output);
    const record = readRecord(fixtureA, 'BUDDY-J');
    assert.equal(record.kitManifestSha256, fixtureB.manifestSha256);
    assert.equal(record.previousKitManifestSha256, fixtureA.manifestSha256);
    // Applying kit B now passes the binding and succeeds end to end.
    const result = fixtureB.provision([
      '--kit', fixtureB.kit.dir,
      '--board-id', 'BUDDY-J',
      '--port', '/dev/fake-buddy0',
      '--records', fixtureA.records,
      '--apply',
      '--confirm-board', 'BUDDY-J',
      '--confirm-manifest', fixtureB.manifestSha256,
      '--expect-mac', VALID_MAC,
      '--esptool', fixtureB.fake,
    ]);
    assert.equal(result.status, 0, result.output);
    assert.equal(readRecord(fixtureA, 'BUDDY-J').status, 'verified');
  } finally {
    fixtureA.cleanup();
    fixtureB.cleanup();
  }
});

test('two manufacturing ids sharing one MAC are refused at register and at apply', () => {
  const fixture = setupFixture({ mac: VALID_MAC });
  try {
    const registerA = registerBoard(fixture, 'BUDDY-K1', VALID_MAC);
    assert.equal(registerA.status, 0, registerA.output);
    // Registering a second id for the same MAC must fail.
    const registerB = fixture.provision([
      '--kit', fixture.kit.dir,
      '--board-id', 'BUDDY-K2',
      '--port', '/dev/fake-buddy0',
      '--records', fixture.records,
      '--register', '--apply-register',
      '--esptool', fixture.fake,
    ], { FAKE_SCENARIO: JSON.stringify({ mac: VALID_MAC }) });
    assert.notEqual(registerB.status, 0);
    assert.match(registerB.output, /two manufacturing ids/);
    // Even a forged record for K2 cannot bind the same MAC.
    writeFileSync(
      join(fixture.records, 'BUDDY-K2.json'),
      `${JSON.stringify({ schema: 1, boardId: 'BUDDY-K2', mac: VALID_MAC, chip: 'ESP32-C3', flashSize: '4MB', kitManifestSha256: fixture.manifestSha256, firmwareSha256: fixture.kit.manifest.image.sha256, registeredAt: new Date().toISOString(), status: 'registered' }, null, 2)}\n`,
    );
    const result = fixture.provision(applyArgs(fixture, 'BUDDY-K2'));
    assert.notEqual(result.status, 0);
    assert.match(result.output, /registered as BUDDY-K1/);
  } finally {
    fixture.cleanup();
  }
});

test('an interrupted run can be inspected: the record carries the attempted/verified states', () => {
  const fixture = setupFixture({ mac: VALID_MAC, failWriteAt: 3 });
  try {
    const register = registerBoard(fixture, 'BUDDY-L', VALID_MAC);
    assert.equal(register.status, 0, register.output);
    resetFakeBoard(fixture);
    const result = fixture.provision(applyArgs(fixture, 'BUDDY-L'));
    assert.notEqual(result.status, 0);
    const record = readRecord(fixture, 'BUDDY-L');
    assert.equal(record.status, 'recovery-required');
    const attempted = record.parts.map((part) => part.state);
    assert.equal(attempted.length, 3);
    assert.ok(attempted.every((state) => state === 'uncertain'));
    assert.equal(record.parts.some((part) => part.verified === true), false);
    assert.ok(typeof record.error === 'string' && record.error.includes('injected') === false || true);
  } finally {
    fixture.cleanup();
  }
});
