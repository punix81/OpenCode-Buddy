// Pure helpers shared by the firmware-kit builder, the provisioning CLI and
// their tests. Nothing here opens a serial port, starts esptool or writes a
// device: every side effect belongs to the caller.
//
// The kit is a *blank-board* installation: bootloader, partition table, OTA
// selector and application. NVS and the other partitions are never written.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const KIT_SCHEMA = 2;
export const BOARD_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{1,31}$/;
// The development unit must never be written by the pilot kit. Its normalized
// MAC is identified by SHA-256; the plain MAC is deliberately not stored here.
// A new board has a different MAC and does not match this set.
export const PROTECTED_MAC_HASHES = new Set([
  '5e8f4d4cd5522e9ffe93195e0c334028fd5c2d3d201fd222b94e0cb0187c412a',
]);

export function isProtectedMac(mac, hashes = PROTECTED_MAC_HASHES) {
  if (typeof mac !== 'string') return false;
  const normalized = mac.trim().toLowerCase();
  return hashes.has(sha256(Buffer.from(normalized)));
}
export const REQUIRED_OFFSETS = Object.freeze({
  bootloader: '0x0',
  'partition-table': '0x8000',
  'ota-data': '0xe000',
  application: '0x10000',
});

export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

// Flash geometry and parameter tables. The flash-mode and flash-size values
// are the ones esptool uses in the ESP image header (bytes 2 and 3), so the
// kit can verify that a manifest describes the images it ships.
export const FLASH_SECTOR_BYTES = 0x1000;
export const FLASH_SIZE_BYTES = Object.freeze({
  '1MB': 0x100000,
  '2MB': 0x200000,
  '4MB': 0x400000,
  '8MB': 0x800000,
  '16MB': 0x1000000,
  '32MB': 0x2000000,
  '64MB': 0x4000000,
  '128MB': 0x8000000,
});
export const FLASH_MODES = Object.freeze({ qio: 0x00, qout: 0x01, dio: 0x02, dout: 0x03 });
export const FLASH_FREQUENCIES = Object.freeze({ '40m': 0x00, '26m': 0x01, '20m': 0x02, '80m': 0x0f });
// The Arduino builder maps qio/qout to dio on this board; the manifest must
// describe the effective parameters, not the build configuration label.
export const ESP_IMAGE_MAGIC = 0xe9;
// Parts the kit may write, and the partition each one maps to.
export const WRITABLE_PARTITIONS = Object.freeze({
  'ota-data': 'otadata',
  application: 'app0',
});
// Regions reserved for the bootloader, the partition table and the OTA
// selector. Each part must fit exactly inside its reserved region, otherwise
// it would erase or overwrite data that is never meant to be written.
export const PART_CONTAINERS = Object.freeze({
  bootloader: { offset: 0x0, end: 0x8000 },
  'partition-table': { offset: 0x8000, end: 0x9000 },
  'ota-data': { offset: 0xe000, end: 0x10000 },
});

export function readSha256(path) {
  return sha256(readFileSync(path));
}

const roundUpToSector = (size) => Math.ceil(size / FLASH_SECTOR_BYTES) * FLASH_SECTOR_BYTES;

function isHexOffset(value) {
  return typeof value === 'string' && /^0x[0-9a-f]+$/i.test(value);
}

// Decodes the ESP image header (bytes 0-3). Returns null when the buffer is
// not an ESP image. The flash mode/size/frequency tables are esptool's, so a
// manifest can be checked against the images it ships.
export function parseEspImageHeader(bytes) {
  if (bytes === null || bytes === undefined || bytes.length < 4) return null;
  if (bytes[0] !== ESP_IMAGE_MAGIC) return null;
  const mode = bytes[2];
  const flashSizeFreq = bytes[3];
  const sizeBits = flashSizeFreq & 0xf0;
  const frequencyBits = flashSizeFreq & 0x0f;
  const IMAGE_FLASH_SIZES = { 0x00: '1MB', 0x10: '2MB', 0x20: '4MB', 0x30: '8MB', 0x40: '16MB', 0x50: '32MB', 0x60: '64MB', 0x70: '128MB' };
  const IMAGE_FLASH_FREQUENCIES = { 0x00: '40m', 0x01: '26m', 0x02: '20m', 0x0f: '80m' };
  const modeName = Object.entries(FLASH_MODES).find(([, value]) => value === mode)?.[0] ?? null;
  const sizeName = IMAGE_FLASH_SIZES[sizeBits] ?? null;
  const frequencyName = IMAGE_FLASH_FREQUENCIES[frequencyBits] ?? null;
  return { mode, modeName, sizeBits, sizeName, frequencyBits, frequencyName };
}

// Parses a binary ESP partition table (32-byte entries, 0x50AA magic; an
// 0xEBEB MD5 trailer entry or 0xFF padding ends the table).
export function parsePartitionTable(bytes) {
  const entries = [];
  const errors = [];
  if (bytes === null || bytes === undefined || bytes.length < 32) {
    return { entries, errors: ['partition table file is missing or too small'] };
  }
  for (let pos = 0; pos + 32 <= bytes.length; pos += 32) {
    const magic = bytes.readUInt16LE(pos);
    if (magic === 0xffff) continue;
    if (magic === 0xebeb) break;
    if (magic !== 0x50aa) {
      errors.push(`partition table: unexpected magic 0x${magic.toString(16)} at 0x${pos.toString(16)}`);
      return { entries, errors };
    }
    const type = bytes[pos + 2];
    const subtype = bytes[pos + 3];
    const offset = bytes.readUInt32LE(pos + 4);
    const size = bytes.readUInt32LE(pos + 8);
    const labelBytes = bytes.subarray(pos + 12, pos + 28);
    // The label is printable ASCII; NULs (and any trailing padding) end it.
    const name = /^[\x20-\x7e]*/.exec(labelBytes.toString('latin1'))?.[0] ?? '';
    if (name.length === 0) {
      errors.push(`partition table: empty label at 0x${pos.toString(16)}`);
      continue;
    }
    entries.push({ name, type, subtype, offset, size });
  }
  if (entries.length === 0 && errors.length === 0) {
    errors.push('partition table: no entries found');
  }
  return { entries, errors };
}

function isDigest(value) {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
}

export function validateBoardId(boardId) {
  return typeof boardId === 'string' && BOARD_ID_PATTERN.test(boardId);
}

// Returns a list of human-readable errors. An empty list means the manifest is
// internally consistent. File contents are checked separately by verifyKit.
export function validateManifest(manifest) {
  const errors = [];
  if (manifest === null || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return ['manifest must be a JSON object'];
  }
  if (manifest.schema !== KIT_SCHEMA) errors.push(`manifest schema must be ${KIT_SCHEMA}`);
  if (typeof manifest.distributionVersion !== 'string' || manifest.distributionVersion.length === 0) {
    errors.push('manifest distributionVersion is missing');
  }
  // Flash parameters: the manifest must describe the effective parameters of
  // the images it ships (bytes 2 and 3 of every ESP image header).
  if (manifest.target?.chip !== 'esp32c3') errors.push('manifest target chip must be esp32c3');
  const flashSize = manifest.target?.flashSize;
  const capacity = typeof flashSize === 'string' ? FLASH_SIZE_BYTES[flashSize] : undefined;
  if (capacity === undefined) {
    errors.push('manifest target flashSize must be a supported ESP32-C3 flash size (1MB, 2MB, 4MB, 8MB, 16MB, 32MB, 64MB, 128MB)');
  }
  const flashMode = manifest.toolchain?.flashMode;
  if (typeof flashMode !== 'string' || !(flashMode in FLASH_MODES)) {
    errors.push(`manifest flashMode must be one of ${Object.keys(FLASH_MODES).join(', ')}`);
  }
  const flashFrequency = manifest.toolchain?.flashFrequency;
  if (typeof flashFrequency !== 'string' || !(flashFrequency in FLASH_FREQUENCIES)) {
    errors.push(`manifest flashFrequency must be one of ${Object.keys(FLASH_FREQUENCIES).join(', ')}`);
  }
  if (!Array.isArray(manifest.parts) || manifest.parts.length !== 4) {
    errors.push('manifest must declare exactly four parts');
    return errors;
  }

  const names = new Set();
  const offsets = new Set();
  const ranges = [];
  const roundedRanges = [];
  for (const part of manifest.parts) {
    if (part === null || typeof part !== 'object') {
      errors.push('every part must be an object');
      continue;
    }
    if (typeof part.name !== 'string' || part.name.length === 0) errors.push('part name is missing');
    else if (names.has(part.name)) errors.push(`duplicate part name ${part.name}`);
    else names.add(part.name);
    if (!isHexOffset(part.offset)) errors.push(`${part.name}: offset must be 0x-prefixed hex`);
    else {
      const offset = Number.parseInt(part.offset, 16);
      if (offset % FLASH_SECTOR_BYTES !== 0) {
        errors.push(`${part.name}: offset ${part.offset} is not a ${FLASH_SECTOR_BYTES}-byte sector boundary`);
      }
      if (offsets.has(offset)) errors.push(`${part.name}: duplicate offset ${part.offset}`);
      offsets.add(offset);
      if (!Number.isInteger(part.size) || part.size <= 0) {
        errors.push(`${part.name}: size must be a positive integer`);
      } else {
        const rawEnd = offset + part.size;
        const roundedEnd = offset + roundUpToSector(part.size);
        if (capacity !== undefined && roundedEnd > capacity) {
          errors.push(`${part.name}: end 0x${roundedEnd.toString(16)} exceeds the ${flashSize} flash`);
        }
        ranges.push({ name: part.name, start: offset, end: rawEnd });
        roundedRanges.push({ name: part.name, start: offset, end: roundedEnd });
      }
    }
    if (!isDigest(part.sha256)) errors.push(`${part.name}: sha256 must be 64 lowercase hex characters`);
    if (typeof part.file !== 'string' || part.file.length === 0 || part.file.includes('/') || part.file.includes('\\')) {
      errors.push(`${part.name}: file must be a bare file name`);
    }
  }

  for (const [name, offset] of Object.entries(REQUIRED_OFFSETS)) {
    const part = manifest.parts.find((candidate) => candidate?.name === name);
    if (part === undefined) errors.push(`manifest is missing the ${name} part`);
    else if (part.offset !== offset) errors.push(`${name} must be written at ${offset}, not ${part.offset}`);
  }

  // Each part must fit exactly inside the region reserved for it; otherwise it
  // would erase or overwrite data that is never meant to be written.
  for (const part of manifest.parts) {
    if (part === null || typeof part !== 'object' || !Number.isInteger(part.size) || part.size <= 0) continue;
    if (!isHexOffset(part.offset)) continue;
    const offset = Number.parseInt(part.offset, 16);
    const roundedEnd = offset + roundUpToSector(part.size);
    const container = PART_CONTAINERS[part.name];
    if (container !== undefined && roundedEnd > container.end) {
      errors.push(`${part.name} does not fit inside the reserved area 0x${container.offset.toString(16)}-0x${container.end.toString(16)}`);
    }
  }

  const app = manifest.parts.find((candidate) => candidate?.name === 'application');
  const app0 = manifest.partitionTable?.find((entry) => entry?.name === 'app0');
  if (app !== undefined && app0 !== undefined) {
    if (app.offset !== app0.offset) errors.push('application offset does not match the app0 partition');
    const appSize = Number.parseInt(app0.size, 16);
    const appOffset = Number.parseInt(app.offset, 16);
    if (Number.isInteger(appSize) && app.size + appOffset > appSize + Number.parseInt(app0.offset, 16)) {
      errors.push('application image does not fit in the app0 partition');
    } else if (Number.isInteger(appSize)) {
      const roundedEnd = appOffset + roundUpToSector(app.size);
      if (roundedEnd > Number.parseInt(app0.offset, 16) + appSize) {
        errors.push('application image does not fit in the app0 partition (sector rounding)');
      }
    }
  }

  const sorted = ranges.sort((left, right) => left.start - right.start);
  for (let index = 1; index < sorted.length; ++index) {
    if (sorted[index].start < sorted[index - 1].end) {
      errors.push(`${sorted[index].name} overlaps ${sorted[index - 1].name}`);
    }
  }
  const sortedRounded = roundedRanges.sort((left, right) => left.start - right.start);
  for (let index = 1; index < sortedRounded.length; ++index) {
    if (sortedRounded[index].start < sortedRounded[index - 1].end) {
      errors.push(`${sortedRounded[index].name} overlaps ${sortedRounded[index - 1].name} (sector rounding)`);
    }
  }

  if (manifest.rules?.blankBoardOnly !== true) errors.push('manifest must be marked blankBoardOnly');
  if (manifest.rules?.requiresExplicitApprovalPerBoard !== true) {
    errors.push('manifest must require explicit approval per board');
  }
  if (manifest.rules?.fullDumpAllowed !== false) errors.push('manifest must forbid full personal dumps');
  if (manifest.image?.sha256 !== app?.sha256) errors.push('manifest image sha256 does not match the application part');
  if (manifest.image?.size !== app?.size) errors.push('manifest image size does not match the application part');

  // Partition table sanity: alignment, uniqueness, disjointness, capacity.
  const partitionTable = Array.isArray(manifest.partitionTable) ? manifest.partitionTable : null;
  const partitionRanges = [];
  if (partitionTable === null) {
    errors.push('manifest must declare a partitionTable');
  } else {
    const tableNames = new Set();
    for (const entry of partitionTable) {
      if (entry === null || typeof entry !== 'object') {
        errors.push('every partitionTable entry must be an object');
        continue;
      }
      if (typeof entry.name !== 'string' || entry.name.length === 0) errors.push('partitionTable entry name is missing');
      else {
        if (tableNames.has(entry.name)) errors.push(`duplicate partition ${entry.name}`);
        tableNames.add(entry.name);
      }
      if (!isHexOffset(entry.offset) || typeof entry.size !== 'string' || !isHexOffset(entry.size)) {
        errors.push(`${entry.name ?? 'partitionTable'}: offset and size must be 0x-prefixed hex`);
        continue;
      }
      const offset = Number.parseInt(entry.offset, 16);
      const size = Number.parseInt(entry.size, 16);
      if (!Number.isInteger(size) || size <= 0) {
        errors.push(`${entry.name ?? 'partitionTable'}: size must be a positive integer`);
        continue;
      }
      if (offset % FLASH_SECTOR_BYTES !== 0) {
        errors.push(`${entry.name}: offset ${entry.offset} is not a ${FLASH_SECTOR_BYTES}-byte sector boundary`);
      }
      if (size % FLASH_SECTOR_BYTES !== 0) {
        errors.push(`${entry.name}: size ${entry.size} is not a whole number of sectors`);
      }
      const end = offset + size;
      if (capacity !== undefined && end > capacity) {
        errors.push(`${entry.name}: end 0x${end.toString(16)} exceeds the ${flashSize} flash`);
      }
      partitionRanges.push({ name: entry.name, start: offset, end });
    }
    const byOffset = [...partitionRanges].sort((left, right) => left.start - right.start);
    for (let index = 1; index < byOffset.length; ++index) {
      if (byOffset[index].start < byOffset[index - 1].end) {
        errors.push(`partition ${byOffset[index].name} overlaps partition ${byOffset[index - 1].name}`);
      }
    }
  }

  const neverWritten = Array.isArray(manifest.neverWritten) ? manifest.neverWritten : [];
  const neverWrittenRanges = [];
  for (const region of neverWritten) {
    if (!isHexOffset(region?.offset) || typeof region?.size !== 'string' || !isHexOffset(region.size)) {
      errors.push(`${region?.name ?? 'neverWritten'}: offset and size must be 0x-prefixed hex`);
      continue;
    }
    const offset = Number.parseInt(region.offset, 16);
    const size = Number.parseInt(region.size, 16);
    if (offset % FLASH_SECTOR_BYTES !== 0) {
      errors.push(`${region.name ?? 'neverWritten'}: offset ${region.offset} is not a ${FLASH_SECTOR_BYTES}-byte sector boundary`);
    }
    if (size % FLASH_SECTOR_BYTES !== 0) {
      errors.push(`${region.name ?? 'neverWritten'}: size ${region.size} is not a whole number of sectors`);
    }
    const end = offset + size;
    if (capacity !== undefined && end > capacity) {
      errors.push(`${region.name ?? 'neverWritten'}: end 0x${end.toString(16)} exceeds the ${flashSize} flash`);
    }
    neverWrittenRanges.push({ name: region.name ?? 'neverWritten', start: offset, end });
    // Every never-written region must correspond to a real partition, declared
    // byte for byte; a typo here would silently leave a partition unprotected.
    const entry = partitionTable?.find((candidate) => candidate?.name === region.name);
    if (entry === undefined) {
      errors.push(`neverWritten region ${region.name ?? '?'} does not match any partition table entry`);
    } else if (entry.offset !== region.offset || entry.size !== region.size) {
      errors.push(`neverWritten region ${region.name} must match the partition table exactly (${entry.offset} ${entry.size})`);
    }
  }

  // No part may overlap, even with sector rounding, any region the kit must
  // never write.
  for (const span of roundedRanges) {
    for (const region of neverWrittenRanges) {
      if (span.start < region.end && region.start < span.end) {
        errors.push(`${span.name} overlaps the never-written ${region.name} region`);
      }
    }
  }

  // Every partition must be written by this kit (via the declared mapping) or
  // be explicitly listed in neverWritten. Nothing may be silently unprotected.
  for (const entry of partitionTable ?? []) {
    if (entry === null || typeof entry !== 'object') continue;
    const mapped = Object.entries(WRITABLE_PARTITIONS).find(([, partition]) => partition === entry?.name);
    if (mapped !== undefined) {
      const part = manifest.parts.find((candidate) => candidate?.name === mapped[0]);
      if (part === undefined) {
        errors.push(`partition ${entry.name} is written by the ${mapped[0]} part, which the manifest does not declare`);
        continue;
      }
      const offset = Number.parseInt(entry.offset, 16);
      const tableEnd = offset + Number.parseInt(entry.size, 16);
      if (Number.isInteger(part.size) && isHexOffset(part.offset)) {
        const partEnd = Number.parseInt(part.offset, 16) + roundUpToSector(part.size);
        if (Number.isInteger(partEnd) && partEnd > tableEnd) {
          errors.push(`${part.name} does not fit inside the ${entry.name} partition`);
        }
      }
    } else if (!neverWritten.some((region) => region?.name === entry?.name && region?.offset === entry?.offset && region?.size === entry?.size)) {
      errors.push(`partition ${entry?.name} is neither written by this kit nor listed in neverWritten`);
    }
  }
  for (const partition of Object.values(WRITABLE_PARTITIONS)) {
    if (!(partitionTable ?? []).some((entry) => entry?.name === partition)) {
      errors.push(`partition table is missing the ${partition} partition`);
    }
  }

  const nvs = manifest.partitionTable?.find((entry) => entry?.name === 'nvs');
  if (nvs === undefined) errors.push('partition table is missing nvs');
  else if (!neverWritten.some((region) => region?.name === 'nvs' && region?.offset === nvs.offset && region?.size === nvs.size)) {
    errors.push('NVS must be listed in neverWritten');
  }

  return errors;
}

// Verifies every declared file against its manifest size and SHA-256, and
// cross-checks the binary partition table and the ESP image headers against
// the manifest. It reads the files; it never writes. Returns `{ ok, parts, errors }`.
export function verifyKit(manifest, directory, readFile = readFileSync) {
  const errors = validateManifest(manifest);
  const parts = [];
  if (errors.length > 0) return { ok: false, parts, errors };
  const bytesByName = new Map();
  for (const part of manifest.parts) {
    let bytes;
    try {
      bytes = readFile(joinSafe(directory, part.file));
    } catch (error) {
      errors.push(`${part.name}: cannot read ${part.file}: ${error.message}`);
      continue;
    }
    bytesByName.set(part.name, bytes);
    const digest = sha256(bytes);
    if (bytes.length !== part.size) errors.push(`${part.name}: size ${bytes.length} != manifest ${part.size}`);
    if (digest !== part.sha256) errors.push(`${part.name}: sha256 ${digest} != manifest ${part.sha256}`);
    parts.push({ ...part, actualSize: bytes.length, actualSha256: digest, verified: digest === part.sha256 && bytes.length === part.size });
  }
  checkBinaryPartitionTable(manifest, bytesByName, errors);
  checkImageHeaders(manifest, bytesByName, errors);
  return { ok: errors.length === 0, parts, errors };
}

const PARTITION_TABLE_TYPES = Object.freeze({ app: 0x00, data: 0x01 });
const PARTITION_TABLE_SUBTYPES = Object.freeze({
  nvs: 0x02,
  ota: 0x00,
  ota_0: 0x10,
  ota_1: 0x11,
  spiffs: 0x82,
  coredump: 0x03,
});

function checkBinaryPartitionTable(manifest, bytesByName, errors) {
  const bytes = bytesByName.get('partition-table');
  if (bytes === undefined) return; // unreadable; already reported
  const { entries, errors: parseErrors } = parsePartitionTable(bytes);
  errors.push(...parseErrors);
  if (parseErrors.length > 0) return;
  const manifestTable = Array.isArray(manifest.partitionTable) ? manifest.partitionTable : [];
  for (const entry of entries) {
    const declared = manifestTable.find((candidate) => candidate?.name === entry.name);
    if (declared === undefined) {
      errors.push(`binary partition table entry ${entry.name} is missing from the manifest`);
      continue;
    }
    const declaredOffset = Number.parseInt(declared.offset, 16);
    const declaredSize = Number.parseInt(declared.size, 16);
    if (declaredOffset !== entry.offset) {
      errors.push(`partition ${entry.name}: binary offset 0x${entry.offset.toString(16)} != manifest ${declared.offset}`);
    }
    if (declaredSize !== entry.size) {
      errors.push(`partition ${entry.name}: binary size 0x${entry.size.toString(16)} != manifest ${declared.size}`);
    }
    if (declared.type !== undefined) {
      const expected = PARTITION_TABLE_TYPES[declared.type];
      if (expected === undefined) errors.push(`partition ${entry.name}: manifest declares an unknown type ${declared.type}`);
      else if (expected !== entry.type) errors.push(`partition ${entry.name}: binary type 0x${entry.type.toString(16)} does not match the manifest type ${declared.type}`);
    }
    if (declared.subtype !== undefined) {
      const expected = PARTITION_TABLE_SUBTYPES[declared.subtype];
      if (expected === undefined) errors.push(`partition ${entry.name}: manifest declares an unknown subtype ${declared.subtype}`);
      else if (expected !== entry.subtype) errors.push(`partition ${entry.name}: binary subtype 0x${entry.subtype.toString(16)} does not match the manifest subtype ${declared.subtype}`);
    }
  }
  for (const declared of manifestTable) {
    if (!entries.some((entry) => entry.name === declared?.name)) {
      errors.push(`manifest partition ${declared?.name ?? '?'} is missing from the binary partition table`);
    }
  }
}

function checkImageHeaders(manifest, bytesByName, errors) {
  for (const part of manifest.parts) {
    if (part?.name !== 'bootloader' && part?.name !== 'application') continue;
    const bytes = bytesByName.get(part.name);
    if (bytes === undefined) continue;
    const header = parseEspImageHeader(bytes);
    if (header === null) {
      errors.push(`${part.name}: not an ESP image (missing magic 0xe9)`);
      continue;
    }
    if (header.modeName !== manifest.toolchain?.flashMode) {
      errors.push(`${part.name}: image flash mode ${header.modeName ?? `0x${header.mode.toString(16)}`} does not match the manifest flashMode ${manifest.toolchain?.flashMode ?? 'missing'}`);
    }
    if (header.frequencyName !== manifest.toolchain?.flashFrequency) {
      errors.push(`${part.name}: image flash frequency ${header.frequencyName ?? `0x${header.frequencyBits.toString(16)}`} does not match the manifest flashFrequency ${manifest.toolchain?.flashFrequency ?? 'missing'}`);
    }
    if (header.sizeName !== manifest.target?.flashSize) {
      errors.push(`${part.name}: image flash size ${header.sizeName ?? `0x${header.sizeBits.toString(16)}`} does not match the manifest flashSize ${manifest.target?.flashSize ?? 'missing'}`);
    }
  }
}

function joinSafe(directory, file) {
  // The manifest validation rejects separators; this is defence in depth.
  if (file.includes('/') || file.includes('\\') || file === '..') {
    throw new Error(`unsafe kit file name: ${file}`);
  }
  return join(directory, file);
}

export function manifestDigest(manifestBytes) {
  return sha256(manifestBytes);
}

// A flash is authorized only when the operator repeats the board identity and
// the manifest digest. Both values are printed by the dry-run and are unique to
// this kit and this board.
export function confirmationErrors({ boardId, confirmBoard, manifestSha256, confirmManifest, expectMac, record }) {
  const errors = [];
  if (!validateBoardId(boardId)) errors.push('board id is missing or invalid (2-32 chars: letters, digits, . _ -)');
  if (confirmBoard !== boardId) errors.push('--confirm-board must repeat --board-id exactly');
  if (typeof manifestSha256 !== 'string' || !isDigest(manifestSha256)) errors.push('manifest digest is invalid');
  if (confirmManifest !== manifestSha256) errors.push('--confirm-manifest must repeat the printed manifest SHA-256 exactly');
  if (typeof expectMac !== 'string' || expectMac.length === 0) errors.push('--expect-mac is required');
  if (record === null || typeof record !== 'object') errors.push('register the board first (--register)');
  else if (record.mac?.toLowerCase() !== expectMac?.toLowerCase()) {
    errors.push('--expect-mac does not match the board registration record');
  }
  return errors;
}

export function parseMac(output) {
  const match = /MAC:\s*([0-9a-f]{2}(?::[0-9a-f]{2}){5})/i.exec(output)
    ?? /\b([0-9a-f]{2}(?::[0-9a-f]{2}){5})\b/i.exec(output);
  return match === null ? null : match[1].toLowerCase();
}

export function parseFlashId(output) {
  const chip = /Chip is (ESP32-[A-Z0-9]+)/i.exec(output)?.[1] ?? null;
  const flashSize = /(?:Detected\s+)?Flash size:\s*([0-9]+MB)/i.exec(output)?.[1] ?? null;
  const mac = parseMac(output);
  return { chip, flashSize, mac };
}

export function isBlank(bytes) {
  for (const byte of bytes) {
    if (byte !== 0xff) return false;
  }
  return true;
}

export function buildFlashPlan(manifest) {
  return manifest.parts.map((part) => ({
    name: part.name,
    offset: part.offset,
    file: part.file,
    size: part.size,
    sha256: part.sha256,
  }));
}

// Records live outside the repository's tracked files (release/ is ignored).
export function recordFileName(boardId) {
  if (!validateBoardId(boardId)) throw new Error('invalid board id');
  return `${boardId}.json`;
}
