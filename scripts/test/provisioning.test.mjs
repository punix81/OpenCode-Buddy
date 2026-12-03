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

function syntheticManifest() {
  const parts = [
    ['bootloader', '0x0', Buffer.from('boot')],
    ['partition-table', '0x8000', Buffer.from('part')],
    ['ota-data', '0xe000', Buffer.from('ota!')],
    ['application', '0x10000', Buffer.from('app!')],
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
    toolchain: { flashMode: 'qio', flashFrequency: '80m' },
    image: { sha256: application.sha256, size: application.size },
    parts,
    partitionTable: [
      { name: 'nvs', offset: '0x9000', size: '0x5000' },
      { name: 'app0', offset: '0x10000', size: '0x140000' },
    ],
    neverWritten: [{ name: 'nvs', offset: '0x9000', size: '0x5000' }],
    rules: { blankBoardOnly: true, requiresExplicitApprovalPerBoard: true, fullDumpAllowed: false },
    bytes: Object.fromEntries(parts.map((part) => [part.file, Buffer.from(`${part.name === 'application' ? 'app!' : part.name === 'bootloader' ? 'boot' : part.name === 'partition-table' ? 'part' : 'ota!'}`)])),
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
