import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createConnection, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import type { Bridge } from '../src/bridge.js';
import { DEFAULT_CONFIG } from '../src/config.js';
import { ipcPaths } from '../src/ipc/paths.js';
import { LiveSource } from '../src/live/source.js';
import { NullLogger } from '../src/logger.js';
import { MAX_SESSIONS, SessionRegistry } from '../src/state/registry.js';
import type { NormalizedEvent } from '../src/state/types.js';

// The admission decision (eviction or saturation refusal) belongs to the
// registry; the source only tracks ownership. This harness wires the two
// exactly like Bridge does so the tests exercise the real integration.

function frame(value: unknown): string {
  return `${JSON.stringify(value)}\n`;
}

function hello(token: string): string {
  return frame({
    v: 1,
    type: 'hello',
    token,
    pid: 1234,
    app: 'cli',
    appVersion: '2.4.1',
    plugin: 'opencode-buddy',
    pluginVersion: '0.1.0',
  });
}

const working = (sessionId: string, at: number): Record<string, unknown> => ({
  v: 1,
  type: 'event',
  event: { kind: 'phase', sessionId, at, status: 'working' },
});

const started = (sessionId: string, at: number): Record<string, unknown> => ({
  v: 1,
  type: 'event',
  event: { kind: 'session.started', sessionId, at },
});

const succeeded = (sessionId: string, at: number): Record<string, unknown> => ({
  v: 1,
  type: 'event',
  event: { kind: 'execution.succeeded', sessionId, at },
});

const permissionAsked = (sessionId: string, at: number): Record<string, unknown> => ({
  v: 1,
  type: 'event',
  event: { kind: 'permission.asked', sessionId, at, requestId: `req_${sessionId}_${at}` },
});

const questionAsked = (sessionId: string, at: number): Record<string, unknown> => ({
  v: 1,
  type: 'event',
  event: { kind: 'question.asked', sessionId, at, requestId: `q_${sessionId}_${at}` },
});

interface Harness {
  registry: SessionRegistry;
  events: NormalizedEvent[];
  evicted: string[];
  saturated: string[];
  live: LiveSource;
  paths: ReturnType<typeof ipcPaths>;
  dir: string;
  connect: () => Promise<Socket>;
  token: () => Promise<string>;
  stop: () => Promise<void>;
}

async function harness(): Promise<Harness> {
  const dir = await mkdtemp(join(tmpdir(), 'buddy-eviction-'));
  const paths = ipcPaths({ OPENCODE_BUDDY_RUNTIME_DIR: dir });
  const events: NormalizedEvent[] = [];
  const evicted: string[] = [];
  const saturated: string[] = [];
  // Forward registry callbacks to the source wiring, mirroring Bridge.
  const bridge = {
    ingest: (event: NormalizedEvent) => {
      events.push(event);
      registry.apply(event);
    },
    setOpenCodeVersion: () => undefined,
    setClients: () => undefined,
    onSessionEvicted: undefined as ((sessionId: string) => void) | undefined,
    onSessionSaturated: undefined as ((sessionId: string) => void) | undefined,
  };
  const registry = new SessionRegistry(5000, {
    onEvict: (id) => {
      evicted.push(id);
      bridge.onSessionEvicted?.(id);
    },
    onSaturated: (id) => {
      saturated.push(id);
      bridge.onSessionSaturated?.(id);
    },
  });
  const live = new LiveSource({
    bridge: bridge as unknown as Bridge,
    config: { ...DEFAULT_CONFIG, source: 'live' },
    logger: new NullLogger(),
    paths,
  });
  await live.start();
  return {
    registry,
    events,
    evicted,
    saturated,
    live,
    paths,
    dir,
    connect: () =>
      new Promise<Socket>((resolve, reject) => {
        const socket = createConnection(paths.socket);
        socket.once('connect', () => resolve(socket));
        socket.once('error', reject);
      }),
    token: () => readFile(paths.tokenFile, 'utf8').then((value) => value.trim()),
    stop: async () => {
      await live.stop();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

async function settle(ms = 120): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

// Feed `count` working sessions ses_1..ses_N from one peer.
async function feedWorking(
  h: Harness,
  peer: Socket,
  count: number,
  baseAt = 1_000,
): Promise<void> {
  for (let index = 1; index <= count; ++index) {
    const id = `ses_${index}`;
    peer.write(frame(started(id, baseAt + index * 10)));
    peer.write(frame(working(id, baseAt + index * 10 + 1)));
  }
  await settle();
}

test('64 sessions from a single peer are all admitted with aliases S01..S64', async () => {
  const h = await harness();
  const peer = await h.connect();
  try {
    peer.write(hello(await h.token()));
    await feedWorking(h, peer, 64);

    const rows = h.registry.list();
    assert.equal(rows.length, MAX_SESSIONS);
    const aliases = rows.map((row) => row.alias).sort();
    assert.equal(new Set(aliases).size, MAX_SESSIONS);
    assert.deepEqual(
      aliases,
      Array.from({ length: 64 }, (_, i) => `S${String(i + 1).padStart(2, '0')}`),
    );
    assert.equal(h.saturated.length, 0);
    assert.equal(h.evicted.length, 0);
  } finally {
    peer.destroy();
    await h.stop();
  }
});

test('the 65th session evicts the oldest terminal row and reuses its alias', async () => {
  const h = await harness();
  const peer = await h.connect();
  try {
    peer.write(hello(await h.token()));
    await feedWorking(h, peer, 64);
    peer.write(frame(succeeded('ses_1', 5_000)));
    await settle();
    peer.write(frame(started('ses_65', 6_000)));
    peer.write(frame(working('ses_65', 6_001)));
    await settle();

    assert.deepEqual(h.evicted, ['ses_1']);
    assert.equal(h.saturated.length, 0);
    assert.equal(h.registry.list().length, MAX_SESSIONS);
    assert.ok(!h.registry.list().some((row) => row.id === 'ses_1'));
    const admitted = h.registry.list().find((row) => row.id === 'ses_65');
    assert.ok(admitted !== undefined);
    assert.equal(admitted.alias, 'S01');
  } finally {
    peer.destroy();
    await h.stop();
  }
});

test('the manually pinned oldest session is never evicted, an unprotected row is', async () => {
  const h = await harness();
  const peer = await h.connect();
  try {
    peer.write(hello(await h.token()));
    await feedWorking(h, peer, 64);
    // Pin ses_1 (the oldest): the first triple tap from AUTO selects the
    // session after the current focus, which is the first row.
    h.registry.nextFocus(2_000);
    const manual = h.registry.focusMode;
    assert.equal(manual, 'manual');
    peer.write(frame(succeeded('ses_2', 5_000)));
    await settle();
    peer.write(frame(started('ses_65', 6_000)));
    peer.write(frame(working('ses_65', 6_001)));
    await settle();

    assert.ok(h.registry.list().some((row) => row.id === 'ses_1'));
    assert.ok(!h.registry.list().some((row) => row.id === 'ses_2'));
    assert.ok(h.registry.list().some((row) => row.id === 'ses_65'));
    assert.deepEqual(h.evicted, ['ses_2']);
  } finally {
    peer.destroy();
    await h.stop();
  }
});

test('a pending permission is never evicted, a pending question is not either', async () => {
  const h = await harness();
  const peer = await h.connect();
  try {
    peer.write(hello(await h.token()));
    await feedWorking(h, peer, 64);
    peer.write(frame(permissionAsked('ses_1', 3_000)));
    peer.write(frame(questionAsked('ses_2', 3_001)));
    peer.write(frame(succeeded('ses_2', 4_000)));
    peer.write(frame(succeeded('ses_3', 4_001)));
    await settle();
    peer.write(frame(started('ses_65', 6_000)));
    peer.write(frame(working('ses_65', 6_001)));
    await settle();

    // ses_1 holds a pending permission and ses_2 a pending question even after
    // the terminal transition would otherwise make them candidates; the only
    // evictable terminal row is ses_3.
    assert.deepEqual(h.evicted, ['ses_3']);
    assert.ok(h.registry.list().some((row) => row.id === 'ses_1'));
    assert.ok(h.registry.list().some((row) => row.id === 'ses_2'));
    assert.ok(h.registry.list().some((row) => row.id === 'ses_65'));
  } finally {
    peer.destroy();
    await h.stop();
  }
});

test('every session active or protected: the new session is refused, nothing is deleted silently', async () => {
  const h = await harness();
  const peer = await h.connect();
  try {
    peer.write(hello(await h.token()));
    await feedWorking(h, peer, 64);
    // Pin ses_1 and give every other row a pending permission: no candidate.
    h.registry.nextFocus(2_000);
    for (let index = 2; index <= 64; ++index) {
      peer.write(frame(permissionAsked(`ses_${index}`, 3_000 + index)));
    }
    await settle();
    const before = h.registry.list().map((row) => row.id).sort();

    peer.write(frame(started('ses_65', 6_000)));
    peer.write(frame(working('ses_65', 6_001)));
    await settle();

    const after = h.registry.list().map((row) => row.id).sort();
    assert.deepEqual(after, before, 'no row may be deleted silently');
    // Each refused event for ses_65 is counted; no existing row is evicted.
    assert.deepEqual(h.saturated, ['ses_65', 'ses_65']);
    assert.equal(h.evicted.length, 0);
    assert.deepEqual(
      h.registry.list().map((row) => row.alias).sort(),
      Array.from({ length: 64 }, (_, i) => `S${String(i + 1).padStart(2, '0')}`),
    );

    // The refusal is sticky: a later event for ses_65 is refused again and
    // still creates nothing.
    peer.write(frame(working('ses_65', 7_000)));
    await settle();
    assert.equal(h.registry.list().length, MAX_SESSIONS);
    assert.deepEqual(h.saturated, ['ses_65', 'ses_65', 'ses_65']);
    // No provenance was emitted for a session that was never admitted.
    assert.ok(
      !h.events.some((event) => event.kind === 'session.peer' && event.sessionId === 'ses_65'),
    );
  } finally {
    peer.destroy();
    await h.stop();
  }
});

test('competing peers share the 64-alias bound with the same protections', async () => {
  const h = await harness();
  const first = await h.connect();
  const second = await h.connect();
  try {
    first.write(hello(await h.token()));
    second.write(hello(await h.token()));
    await feedWorking(h, first, 63);
    // Peer 2 owns the 64th row.
    second.write(frame(started('ses_from_peer2', 1_650)));
    second.write(frame(working('ses_from_peer2', 1_651)));
    await settle();
    assert.equal(h.registry.list().length, MAX_SESSIONS);

    // The pin of peer 1's oldest row protects it against peer 2's new session.
    h.registry.nextFocus(2_000);
    first.write(frame(succeeded('ses_2', 5_000)));
    await settle();
    second.write(frame(started('ses_peer2_new', 6_000)));
    second.write(frame(working('ses_peer2_new', 6_001)));
    await settle();

    assert.ok(h.registry.list().some((row) => row.id === 'ses_1'));
    assert.ok(h.registry.list().some((row) => row.id === 'ses_peer2_new'));
    assert.deepEqual(h.evicted, ['ses_2']);
  } finally {
    first.destroy();
    second.destroy();
    await h.stop();
  }
});

test('256 creations keep 64 unique S01..S64 aliases and no ghost ownership', async () => {
  const h = await harness();
  const peer = await h.connect();
  try {
    peer.write(hello(await h.token()));
    for (let index = 1; index <= 256; ++index) {
      peer.write(frame(started(`bulk_${index}`, 1_000 + index * 10)));
    }
    await settle(300);

    const rows = h.registry.list();
    assert.equal(rows.length, MAX_SESSIONS);
    const aliases = rows.map((row) => row.alias);
    assert.equal(new Set(aliases).size, MAX_SESSIONS);
    for (const alias of aliases) {
      assert.match(alias, /^S(0[1-9]|[1-5][0-9]|6[0-4])$/);
    }
    // 192 rows were evicted to keep the bound; none was deleted silently
    // without firing the eviction callback.
    assert.equal(h.evicted.length, 256 - MAX_SESSIONS);
    assert.equal(h.saturated.length, 0);
  } finally {
    peer.destroy();
    await h.stop();
  }
});
