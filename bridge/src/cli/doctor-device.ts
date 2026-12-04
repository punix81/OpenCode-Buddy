// Pure device-selection logic for the doctor's permission check.
//
// The doctor never prints hardware identifiers: diagnostics meant to be shared
// must not carry serials or MACs. Paths such as /dev/ttyACM1 are not personal
// data; a serial is. Only paths, counts and match outcomes leave this module.
//
// Nothing here opens, writes or claims a port.

import type { DeviceCandidate } from '../device/discovery.js';

export interface PermissionPorts {
  ports: string[];
  // How the selection happened, for the diagnostic line.
  selection:
    | 'configured-port'
    | 'configured-serial'
    | 'configured-serial-no-match'
    | 'auto-detected'
    | 'none';
}

export interface PermissionSelectionConfig {
  port?: string | null;
  deviceSerial?: string | null;
}

export function resolvePermissionPorts(
  config: PermissionSelectionConfig | undefined,
  candidates: readonly DeviceCandidate[],
): PermissionPorts {
  if (config?.port !== undefined && config.port !== null && config.port !== '') {
    return { ports: [config.port], selection: 'configured-port' };
  }
  if (config?.deviceSerial !== undefined && config.deviceSerial !== null && config.deviceSerial !== '') {
    const wanted = config.deviceSerial.toLowerCase();
    const matches = candidates
      .filter((candidate) => (candidate.serialNumber ?? '').toLowerCase() === wanted)
      .map((candidate) => candidate.path);
    return matches.length >= 1
      ? { ports: matches, selection: 'configured-serial' }
      : { ports: [], selection: 'configured-serial-no-match' };
  }
  if (candidates.length === 0) return { ports: [], selection: 'none' };
  return { ports: candidates.map((candidate) => candidate.path), selection: 'auto-detected' };
}

// Describes candidates without revealing any serial or MAC: the number of
// devices, their paths and whether each matches the configured serial.
export function describeCandidates(
  candidates: readonly DeviceCandidate[],
  config: { deviceSerial?: string | null } | undefined,
): string {
  if (candidates.length === 0) return '0 devices';
  const wanted = config?.deviceSerial?.toLowerCase() ?? undefined;
  const describe = (candidate: DeviceCandidate): string => {
    if (wanted === undefined) return candidate.path;
    const match = (candidate.serialNumber ?? '').toLowerCase() === wanted;
    return `${candidate.path} match=${match ? 'yes' : 'no'}`;
  };
  return `${candidates.length} device(s): ${candidates.map(describe).join(', ')}`;
}
