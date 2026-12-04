import assert from 'node:assert/strict';
import test from 'node:test';

import {
  describeCandidates,
  resolvePermissionPorts,
} from '../src/cli/doctor-device.js';
import type { DeviceCandidate } from '../src/device/discovery.js';

const buddy = (path: string, serialNumber?: string): DeviceCandidate => ({
  path,
  vendorId: '303a',
  productId: '1001',
  ...(serialNumber !== undefined ? { serialNumber } : {}),
});

test('an explicit port always wins, even with no reachable device', () => {
  const resolved = resolvePermissionPorts({ port: '/dev/ttyACM7' }, []);
  assert.deepEqual(resolved, { ports: ['/dev/ttyACM7'], selection: 'configured-port' });
});

test('an explicit port wins over a configured serial and over candidates', () => {
  const candidates = [buddy('/dev/ttyACM0', 'ser-a')];
  const resolved = resolvePermissionPorts({ port: '/dev/ttyACM9', deviceSerial: 'ser-a' }, candidates);
  assert.deepEqual(resolved.ports, ['/dev/ttyACM9']);
  assert.equal(resolved.selection, 'configured-port');
});

test('auto-detection with one device resolves that device', () => {
  const resolved = resolvePermissionPorts(undefined, [buddy('/dev/ttyACM0', 'ser-a')]);
  assert.deepEqual(resolved, { ports: ['/dev/ttyACM0'], selection: 'auto-detected' });
});

test('auto-detection with several devices resolves them all', () => {
  const candidates = [
    buddy('/dev/ttyACM0', 'ser-a'),
    buddy('/dev/ttyACM1', 'ser-b'),
    buddy('/dev/ttyACM2', 'ser-c'),
  ];
  const resolved = resolvePermissionPorts(undefined, candidates);
  assert.deepEqual(resolved.ports, ['/dev/ttyACM0', '/dev/ttyACM1', '/dev/ttyACM2']);
  assert.equal(resolved.selection, 'auto-detected');
});

test('auto-detection with no device finds nothing to check', () => {
  assert.deepEqual(resolvePermissionPorts(undefined, []), { ports: [], selection: 'none' });
  assert.deepEqual(resolvePermissionPorts({}, []), { ports: [], selection: 'none' });
});

test('a configured serial selects the matching device', () => {
  const candidates = [
    buddy('/dev/ttyACM0', 'SERIAL-A'),
    buddy('/dev/ttyACM1', 'SERIAL-B'),
  ];
  const resolved = resolvePermissionPorts({ deviceSerial: 'serial-b' }, candidates);
  assert.deepEqual(resolved, { ports: ['/dev/ttyACM1'], selection: 'configured-serial' });
});

test('a configured serial that matches nothing reports no match', () => {
  const candidates = [buddy('/dev/ttyACM0', 'SERIAL-A')];
  const resolved = resolvePermissionPorts({ deviceSerial: 'NOT-THERE' }, candidates);
  assert.deepEqual(resolved, { ports: [], selection: 'configured-serial-no-match' });
});

test('a configured serial with no candidates reports no match', () => {
  const resolved = resolvePermissionPorts({ deviceSerial: 'SERIAL-A' }, []);
  assert.equal(resolved.selection, 'configured-serial-no-match');
  assert.deepEqual(resolved.ports, []);
});

test('describeCandidates never prints a serial, only paths and match', () => {
  const candidates = [
    buddy('/dev/ttyACM0', 'SUPER-SECRET-SERIAL-A'),
    buddy('/dev/ttyACM1', 'SUPER-SECRET-SERIAL-B'),
  ];
  const text = describeCandidates(candidates, { deviceSerial: 'SUPER-SECRET-SERIAL-B' });
  assert.ok(!text.includes('SUPER-SECRET-SERIAL-A'));
  assert.ok(!text.includes('SUPER-SECRET-SERIAL-B'));
  assert.ok(text.includes('/dev/ttyACM0'));
  assert.ok(text.includes('/dev/ttyACM1'));
  assert.ok(text.includes('match=no'));
  assert.ok(text.includes('match=yes'));
});

test('describeCandidates with no configured serial shows only paths', () => {
  const candidates = [buddy('/dev/ttyACM3', 'ANY-SERIAL')];
  const text = describeCandidates(candidates, undefined);
  assert.equal(text, '1 device(s): /dev/ttyACM3');
  assert.ok(!text.includes('ANY-SERIAL'));
});
