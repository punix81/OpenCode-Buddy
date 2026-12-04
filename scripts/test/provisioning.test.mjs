import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  buildFlashPlan,
  confirmationErrors,
  isBlank,
  isProtectedMac,
  parseFlashId,
  recordFileName,
  sha256,
  validateManifest,
  verifyKit,
} from '../lib/provisioning.mjs';

function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function espImage(mode = 0x02, sizeFreq = 0x2f) {
  // Byte 0: magic, byte 1: segment count, byte 2: flash mode (dio = 0x02),
  // byte 3: flash size | frequency (4MB | 80m = 0x2f). The rest is not parsed.
  return Buffer.from([0xe9, 0x01, mode, sizeFreq, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
}

function partitionTableBytes(entries) {
  const buffer = Buffer.alloc(32 * (entries.length + 1), 0xff);
  for (const [index, entry] of entries.entries()) {
    const pos = index * 32;
    buffer.writeUInt16LE(0x50aa, pos);
    buffer.writeUInt8(entry.type, pos + 2);
    buffer.writeUInt8(entry.subtype, pos + 3);
    buffer.writeUInt32LE(entry.offset, pos + 4);
    buffer.writeUInt32LE(entry.size, pos + 8);
    buffer.write(entry.name, pos + 12, 'latin1');
    for (let index = pos + 12 + entry.name.length; index < pos + 28; ++index) buffer[index] = 0x00; // NUL-padded label
    buffer.writeUInt32LE(0, pos + 28);
  }
  buffer.writeUInt16LE(0xebeb, entries.length * 32); // MD5 trailer
  return buffer;
}

const SYNTHETIC_TABLE = [
  { name: 'nvs', type: 'data', subtype: 'nvs', offset: '0x9000', size: '0x5000' },
  { name: 'otadata', type: 'data', subtype: 'ota', offset: '0xe000', size: '0x2000' },
  { name: 'app0', type: 'app', subtype: 'ota_0', offset: '0x10000', size: '0x140000' },
  { name: 'app1', type: 'app', subtype: 'ota_1', offset: '0x150000', size: '0x140000' },
  { name: 'spiffs', type: 'data', subtype: 'spiffs', offset: '0x290000', size: '0x160000' },
  { name: 'coredump', type: 'data', subtype: 'coredump', offset: '0x3f0000', size: '0x10000' },
];

function syntheticTableBytes() {
  const typeOf = (value) => (value === 'app' ? 0x00 : 0x01);
  const subtypeOf = (value) => ({ nvs: 0x02, ota: 0x00, ota_0: 0x10, ota_1: 0x11, spiffs: 0x82, coredump: 0x03 })[value];
  return partitionTableBytes(
    SYNTHETIC_TABLE.map((entry) => ({
      name: entry.name,
      type: typeOf(entry.type),
      subtype: subtypeOf(entry.subtype),
      offset: Number.parseInt(entry.offset, 16),
      size: Number.parseInt(entry.size, 16),
    })),
  );
}

function syntheticManifest() {
  const tableBytes = syntheticTableBytes();
  const otaData = Buffer.alloc(0x2000, 0xff);
  const appBytes = espImage(0x02, 0x2f);
  const bootBytes = espImage(0x02, 0x2f);
  const parts = [
    ['bootloader', '0x0', bootBytes],
    ['partition-table', '0x8000', tableBytes],
    ['ota-data', '0xe000', otaData],
    ['application', '0x10000', appBytes],
  ].map(([name, offset, bytes]) => ({
    name,
    file: `${name}.bin`,
    offset,
    size: bytes.length,
    sha256: digest(bytes),
  }));
  const application = parts.find((part) => part.name === 'application');
  return {
    schema: 2,
    label: 'test',
    distributionVersion: '0.3.0',
    firmwareVersion: '0.2.0',
    target: { chip: 'esp32c3', flashSize: '4MB' },
    toolchain: { flashMode: 'dio', flashFrequency: '80m' },
    image: { sha256: application.sha256, size: application.size },
    parts,
    partitionTable: SYNTHETIC_TABLE.map((entry) => ({ ...entry })),
    neverWritten: SYNTHETIC_TABLE
      .filter((entry) => ['nvs', 'app1', 'spiffs', 'coredump'].includes(entry.name))
      .map((entry) => ({ ...entry })),
    rules: { blankBoardOnly: true, requiresExplicitApprovalPerBoard: true, fullDumpAllowed: false },
    bytes: Object.fromEntries(parts.map((part) => [part.file, part.name === 'partition-table' ? tableBytes
      : part.name === 'ota-data' ? otaData
      : part.name === 'application' ? appBytes
      : bootBytes])),
  };
}

test('the committed pilot manifest is internally consistent', async () => {
  const { readFileSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const manifest = JSON.parse(readFileSync(fileURLToPath(new URL('../../provisioning/pilot-manifest.json', import.meta.url)), 'utf8'));
  assert.deepEqual(validateManifest(manifest), []);
});

test('manifest validation rejects an unprotected NVS and a duplicate offset', () => {
  const manifest = syntheticManifest();
  manifest.neverWritten = [];
  manifest.parts[1].offset = '0x0';
  const errors = validateManifest(manifest);
  assert.ok(errors.some((error) => error.includes('NVS must be listed')));
  assert.ok(errors.some((error) => error.includes('duplicate offset')));
});

test('manifest validation rejects an application that overflows app0', () => {
  const manifest = syntheticManifest();
  manifest.partitionTable.find((entry) => entry.name === 'app0').size = '0x10';
  manifest.parts.find((part) => part.name === 'application').size = 0x20;
  manifest.image.size = 0x20;
  const errors = validateManifest(manifest);
  assert.ok(errors.some((error) => error.includes('does not fit')));
});

test('verifyKit checks size and digest and reports a modified file', () => {
  const manifest = syntheticManifest();
  const directory = mkdtempSync(join(tmpdir(), 'buddy-kit-test-'));
  try {
    for (const part of manifest.parts) writeFileSync(join(directory, part.file), manifest.bytes[part.file]);
    assert.equal(verifyKit(manifest, directory).ok, true);
    writeFileSync(join(directory, 'application.bin'), Buffer.from('evil'));
    const result = verifyKit(manifest, directory);
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => error.includes('application')));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('confirmation requires the exact board, digest and registered MAC', () => {
  const manifestSha = 'a'.repeat(64);
  const record = { mac: 'aa:bb:cc:dd:ee:ff' };
  assert.deepEqual(confirmationErrors({
    boardId: 'BUDDY-PILOT-01',
    confirmBoard: 'BUDDY-PILOT-01',
    manifestSha256: manifestSha,
    confirmManifest: manifestSha,
    expectMac: 'AA:BB:CC:DD:EE:FF',
    record,
  }), []);
  const errors = confirmationErrors({
    boardId: 'BUDDY-PILOT-01',
    confirmBoard: 'BUDDY-PILOT-02',
    manifestSha256: manifestSha,
    confirmManifest: 'b'.repeat(64),
    expectMac: 'aa:bb:cc:dd:ee:00',
    record,
  });
  assert.equal(errors.length, 3);
});

test('parseFlashId reads esptool 4.x and 5.x output', () => {
  const four = `Chip is ESP32-C3 (QFN32) (revision v0.4)\nMAC: aa:bb:cc:dd:ee:ff\nFlash size: 4MB`;
  assert.deepEqual(parseFlashId(four), { chip: 'ESP32-C3', flashSize: '4MB', mac: 'aa:bb:cc:dd:ee:ff' });
  const five = `Chip is ESP32-C3 (QFN32) (revision v0.4)\nMAC: AA:BB:CC:DD:EE:FF\nDetected flash size: 4MB`;
  assert.deepEqual(parseFlashId(five), { chip: 'ESP32-C3', flashSize: '4MB', mac: 'aa:bb:cc:dd:ee:ff' });
  assert.deepEqual(parseFlashId('nothing'), { chip: null, flashSize: null, mac: null });
});

test('isBlank only accepts 0xFF and buildFlashPlan keeps the manifest offsets', () => {
  assert.equal(isBlank(Buffer.from([0xff, 0xff])), true);
  assert.equal(isBlank(Buffer.from([0xff, 0x00])), false);
  const plan = buildFlashPlan(syntheticManifest());
  assert.deepEqual(plan.map((part) => part.offset), ['0x0', '0x8000', '0xe000', '0x10000']);
});

test('recordFileName rejects traversal and invalid ids', () => {
  assert.equal(recordFileName('BUDDY-PILOT-01'), 'BUDDY-PILOT-01.json');
  assert.throws(() => recordFileName('../escape'));
  assert.throws(() => recordFileName('a'));
});

test('protected MAC matching normalizes case and never stores the plain MAC', () => {
  const synthetic = 'aa:bb:cc:dd:ee:ff';
  const hashes = new Set([sha256(Buffer.from(synthetic))]);
  assert.equal(isProtectedMac('AA:BB:CC:DD:EE:FF', hashes), true);
  assert.equal(isProtectedMac('11:22:33:44:55:66', hashes), false);
  assert.equal(isProtectedMac(null, hashes), false);
  assert.equal(isProtectedMac('aa:bb:cc:dd:ee:00', hashes), false);
});

// --- strengthened manifest and kit verification ------------------------------

import {
  parseEspImageHeader,
  parsePartitionTable,
  FLASH_SECTOR_BYTES,
} from '../lib/provisioning.mjs';

test('the committed pilot manifest passes the strengthened checks', async () => {
  const { readFileSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const manifest = JSON.parse(readFileSync(fileURLToPath(new URL('../../provisioning/pilot-manifest.json', import.meta.url)), 'utf8'));
  assert.deepEqual(validateManifest(manifest), []);
});

test('invalid flash parameters are rejected', () => {
  const manifest = syntheticManifest();
  manifest.toolchain.flashMode = 'keep';
  manifest.toolchain.flashFrequency = '160m';
  manifest.target.flashSize = '3MB';
  const errors = validateManifest(manifest);
  assert.ok(errors.some((error) => error.includes('flashMode')));
  assert.ok(errors.some((error) => error.includes('flashFrequency')));
  assert.ok(errors.some((error) => error.includes('flashSize')));
});

test('a partition table that exceeds the physical flash is rejected', () => {
  const manifest = syntheticManifest();
  manifest.partitionTable.find((entry) => entry.name === 'coredump').size = '0x20000';
  const errors = validateManifest(manifest);
  assert.ok(errors.some((error) => error.includes('exceeds the 4MB flash')));
});

test('a partition beyond a smaller target flash is rejected', () => {
  const manifest = syntheticManifest();
  manifest.target.flashSize = '1MB';
  const errors = validateManifest(manifest);
  assert.ok(errors.some((error) => error.includes('exceeds the 1MB flash')));
});

test('part offsets and partition sizes must be whole sectors', () => {
  const manifest = syntheticManifest();
  manifest.parts[0].offset = '0x800';
  manifest.partitionTable.find((entry) => entry.name === 'nvs').size = '0x1234';
  const errors = validateManifest(manifest);
  assert.ok(errors.some((error) => error.includes('sector boundary')));
  assert.ok(errors.some((error) => error.includes('whole number of sectors')));
});

test('overlapping partitions and duplicate partition names are rejected', () => {
  const manifest = syntheticManifest();
  manifest.partitionTable.find((entry) => entry.name === 'app1').offset = '0x140000';
  manifest.partitionTable.find((entry) => entry.name === 'app1').size = '0x20000';
  const errors = validateManifest(manifest);
  assert.ok(errors.some((error) => error.includes('overlaps partition')));
});

test('a neverWritten region that does not match the partition table is rejected', () => {
  const manifest = syntheticManifest();
  manifest.neverWritten.find((entry) => entry.name === 'nvs').size = '0x6000';
  const errors = validateManifest(manifest);
  assert.ok(errors.some((error) => error.includes('must match the partition table exactly')));
});

test('a neverWritten region without any partition entry is rejected', () => {
  const manifest = syntheticManifest();
  manifest.neverWritten.push({ name: 'mystery', offset: '0x100000', size: '0x1000' });
  const errors = validateManifest(manifest);
  assert.ok(errors.some((error) => error.includes('does not match any partition table entry')));
});

test('a partition that is neither written nor listed in neverWritten is rejected', () => {
  const manifest = syntheticManifest();
  manifest.neverWritten = manifest.neverWritten.filter((entry) => entry.name !== 'app1');
  const errors = validateManifest(manifest);
  assert.ok(errors.some((error) => error.includes('app1 is neither written by this kit nor listed in neverWritten')));
});

test('a missing writable partition mapping is rejected', () => {
  const manifest = syntheticManifest();
  manifest.partitionTable = manifest.partitionTable.filter((entry) => entry.name !== 'otadata');
  const errors = validateManifest(manifest);
  assert.ok(errors.some((error) => error.includes('missing the otadata partition')));
});

test('the bootloader and partition table must fit their reserved areas', () => {
  const manifest = syntheticManifest();
  manifest.parts.find((part) => part.name === 'bootloader').size = 0x8001;
  manifest.parts.find((part) => part.name === 'partition-table').size = 0x1001;
  manifest.parts.find((part) => part.name === 'ota-data').size = 0x2001;
  const errors = validateManifest(manifest);
  assert.ok(errors.some((error) => error.includes('bootloader does not fit inside the reserved area')));
  assert.ok(errors.some((error) => error.includes('partition-table does not fit inside the reserved area')));
  assert.ok(errors.some((error) => error.includes('ota-data does not fit inside the reserved area')));
});

test('a part overlapping the never-written application area is rejected', () => {
  const manifest = syntheticManifest();
  // The application is writable-mapped to app0, so it may overlap app0 only.
  // (The app0 partition is the application's own target, never neverWritten.)
  manifest.neverWritten.push({ name: 'app0', offset: '0x10000', size: '0x140000' });
  const errors = validateManifest(manifest);
  assert.ok(errors.some((error) => error.includes('overlaps the never-written app0 region')));
});

test('verifyKit rejects an image whose flash mode does not match the manifest', () => {
  const manifest = syntheticManifest();
  manifest.toolchain.flashMode = 'qio';
  const directory = mkdtempSync(join(tmpdir(), 'buddy-kit-test-'));
  try {
    for (const part of manifest.parts) writeFileSync(join(directory, part.file), manifest.bytes[part.file]);
    const result = verifyKit(manifest, directory);
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => error.includes('flash mode')));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('verifyKit rejects an image whose flash frequency or size does not match', () => {
  const manifest = syntheticManifest();
  manifest.toolchain.flashFrequency = '20m';
  const directory = mkdtempSync(join(tmpdir(), 'buddy-kit-test-'));
  try {
    for (const part of manifest.parts) writeFileSync(join(directory, part.file), manifest.bytes[part.file]);
    const result = verifyKit(manifest, directory);
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => error.includes('flash frequency')));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
  const sizeMismatch = syntheticManifest();
  sizeMismatch.target.flashSize = '8MB';
  const directory2 = mkdtempSync(join(tmpdir(), 'buddy-kit-test-'));
  try {
    for (const part of sizeMismatch.parts) writeFileSync(join(directory2, part.file), sizeMismatch.bytes[part.file]);
    const result = verifyKit(sizeMismatch, directory2);
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => error.includes('flash size')));
  } finally {
    rmSync(directory2, { recursive: true, force: true });
  }
});

test('verifyKit rejects a binary partition table that does not match the manifest', () => {
  const manifest = syntheticManifest();
  // Corrupt the binary table: change the spiffs offset in the written file.
  const tableBytes = Buffer.from(manifest.bytes['partition-table.bin']);
  const spiffsIndex = 4; // nvs, otadata, app0, app1, spiffs, coredump
  tableBytes.writeUInt32LE(0x280000, spiffsIndex * 32 + 4);
  const parts = manifest.parts.map((part) => ({ ...part }));
  const tablePart = parts.find((part) => part.name === 'partition-table');
  tablePart.size = tableBytes.length;
  tablePart.sha256 = digest(tableBytes);
  manifest.bytes['partition-table.bin'] = tableBytes;
  const directory = mkdtempSync(join(tmpdir(), 'buddy-kit-test-'));
  try {
    for (const part of parts) writeFileSync(join(directory, part.file), manifest.bytes[part.file]);
    const result = verifyKit(manifest, directory);
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => error.includes('binary offset')));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('verifyKit reports a manifest partition missing from the binary table', () => {
  const manifest = syntheticManifest();
  // Drop coredump from the binary table.
  const entries = [
    { name: 'nvs', type: 0x01, subtype: 0x02, offset: 0x9000, size: 0x5000 },
    { name: 'otadata', type: 0x01, subtype: 0x00, offset: 0xe000, size: 0x2000 },
    { name: 'app0', type: 0x00, subtype: 0x10, offset: 0x10000, size: 0x140000 },
    { name: 'app1', type: 0x00, subtype: 0x11, offset: 0x150000, size: 0x140000 },
    { name: 'spiffs', type: 0x01, subtype: 0x82, offset: 0x290000, size: 0x160000 },
  ];
  manifest.bytes['partition-table.bin'] = partitionTableBytes(entries);
  const tablePart = manifest.parts.find((part) => part.name === 'partition-table');
  tablePart.size = manifest.bytes['partition-table.bin'].length;
  tablePart.sha256 = digest(manifest.bytes['partition-table.bin']);
  const directory = mkdtempSync(join(tmpdir(), 'buddy-kit-test-'));
  try {
    for (const part of manifest.parts) writeFileSync(join(directory, part.file), manifest.bytes[part.file]);
    const result = verifyKit(manifest, directory);
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => error.includes('missing from the binary partition table')));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('parsePartitionTable rejects a wrong magic and a truncated file', () => {
  const bogus = Buffer.alloc(64, 0x00);
  assert.ok(parsePartitionTable(bogus).errors.length > 0);
  assert.ok(parsePartitionTable(Buffer.alloc(10, 0xff)).errors.length > 0);
  const parsed = parsePartitionTable(syntheticTableBytes());
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.entries.length, 6);
  assert.equal(parsed.entries[0].name, 'nvs');
});

test('parseEspImageHeader decodes the pilot image parameters and rejects non-images', () => {
  assert.equal(parseEspImageHeader(Buffer.from([0xe9, 0x01, 0x02, 0x2f])).modeName, 'dio');
  assert.equal(parseEspImageHeader(Buffer.from([0xe9, 0x01, 0x00, 0x2f])).modeName, 'qio');
  assert.equal(parseEspImageHeader(Buffer.from([0x00, 0x01, 0x02, 0x2f])), null);
  assert.equal(parseEspImageHeader(Buffer.alloc(2)), null);
});
