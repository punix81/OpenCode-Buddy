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

export function readSha256(path) {
  return sha256(readFileSync(path));
}

function isHexOffset(value) {
  return typeof value === 'string' && /^0x[0-9a-f]+$/i.test(value);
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
  if (manifest.target?.chip !== 'esp32c3') errors.push('manifest target chip must be esp32c3');
  if (manifest.target?.flashSize !== '4MB') errors.push('manifest target flashSize must be 4MB');
  if (!Array.isArray(manifest.parts) || manifest.parts.length !== 4) {
    errors.push('manifest must declare exactly four parts');
    return errors;
  }

  const names = new Set();
  const offsets = new Set();
  const ranges = [];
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
      if (offsets.has(offset)) errors.push(`${part.name}: duplicate offset ${part.offset}`);
      offsets.add(offset);
      if (!Number.isInteger(part.size) || part.size <= 0) {
        errors.push(`${part.name}: size must be a positive integer`);
      } else {
        ranges.push({ name: part.name, start: offset, end: offset + part.size });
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

  const app = manifest.parts.find((candidate) => candidate?.name === 'application');
  const app0 = manifest.partitionTable?.find((entry) => entry?.name === 'app0');
  if (app !== undefined && app0 !== undefined) {
    if (app.offset !== app0.offset) errors.push('application offset does not match the app0 partition');
    const appSize = Number.parseInt(app0.size, 16);
    if (Number.isInteger(appSize) && app.size + Number.parseInt(app.offset, 16) > Number.parseInt(app0.offset, 16) + appSize) {
      errors.push('application image does not fit in the app0 partition');
    }
  }

  const sorted = ranges.sort((left, right) => left.start - right.start);
  for (let index = 1; index < sorted.length; ++index) {
    if (sorted[index].start < sorted[index - 1].end) {
      errors.push(`${sorted[index].name} overlaps ${sorted[index - 1].name}`);
    }
  }

  if (manifest.rules?.blankBoardOnly !== true) errors.push('manifest must be marked blankBoardOnly');
  if (manifest.rules?.requiresExplicitApprovalPerBoard !== true) {
    errors.push('manifest must require explicit approval per board');
  }
  if (manifest.rules?.fullDumpAllowed !== false) errors.push('manifest must forbid full personal dumps');
  if (manifest.image?.sha256 !== app?.sha256) errors.push('manifest image sha256 does not match the application part');
  if (manifest.image?.size !== app?.size) errors.push('manifest image size does not match the application part');

  const neverWritten = Array.isArray(manifest.neverWritten) ? manifest.neverWritten : [];
  for (const region of neverWritten) {
    if (!isHexOffset(region.offset) || typeof region.size !== 'string' || !isHexOffset(region.size)) {
      errors.push(`${region.name ?? 'neverWritten'}: offset and size must be 0x-prefixed hex`);
    }
  }
  const nvs = manifest.partitionTable?.find((entry) => entry?.name === 'nvs');
  if (nvs === undefined) errors.push('partition table is missing nvs');
  else if (!neverWritten.some((region) => region.offset === nvs.offset)) {
    errors.push('NVS must be listed in neverWritten');
  }

  return errors;
}

// Verifies every declared file against its manifest size and SHA-256. It reads
// the files; it never writes. Returns `{ ok, parts, errors }`.
export function verifyKit(manifest, directory, readFile = readFileSync) {
  const errors = validateManifest(manifest);
  const parts = [];
  if (errors.length > 0) return { ok: false, parts, errors };
  for (const part of manifest.parts) {
    let bytes;
    try {
      bytes = readFile(joinSafe(directory, part.file));
    } catch (error) {
      errors.push(`${part.name}: cannot read ${part.file}: ${error.message}`);
      continue;
    }
    const digest = sha256(bytes);
    if (bytes.length !== part.size) errors.push(`${part.name}: size ${bytes.length} != manifest ${part.size}`);
    if (digest !== part.sha256) errors.push(`${part.name}: sha256 ${digest} != manifest ${part.sha256}`);
    parts.push({ ...part, actualSize: bytes.length, actualSha256: digest, verified: digest === part.sha256 && bytes.length === part.size });
  }
  return { ok: errors.length === 0, parts, errors };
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
