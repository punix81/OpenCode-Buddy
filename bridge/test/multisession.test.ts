import assert from 'node:assert/strict';
import test from 'node:test';

import { Bridge } from '../src/bridge.js';
import { DEFAULT_CONFIG } from '../src/config.js';
import { NullLogger } from '../src/logger.js';
import { Simulator } from '../src/simulator/simulator.js';
import { MemoryTransport } from '../src/transport/memory.js';
import type { Transport, TransportHandlers } from '../src/transport/types.js';

const SESSIONS_CAPS = ['config.partial', 'state.opencodeVersion', 'sessions.list'];

class RecordingTransport implements Transport {
  readonly writes: string[] = [];
  constructor(private readonly inner: Transport) {}
  setHandlers(handlers: TransportHandlers): void {
    this.inner.setHandlers(handlers);
  }
  open(): Promise<void> {
    return this.inner.open();
  }
  close(): Promise<void> {
    return this.inner.close();
  }
  isOpen(): boolean {
    return this.inner.isOpen();
  }
  write(data: string): Promise<void> {
    this.writes.push(data);
    return this.inner.write(data);
  }
}

async function settle(rounds = 12): Promise<void> {
  for (let i = 0; i < rounds; ++i) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

function config() {
  return {
    ...DEFAULT_CONFIG,
    source: 'live' as const,
    heartbeatMs: 50,
    linkTimeoutMs: 200,
    stateIntervalMs: 50,
    focusHoldMs: 5000,
  };
}

interface Harness {
  bridge: Bridge;
  simulator: Simulator;
  recorder: RecordingTransport;
  clock: { now: number };
  tick: () => Promise<void>;
  close: () => Promise<void>;
}

async function harness(caps?: string[]): Promise<Harness> {
  const [bridgeSide, deviceSide] = MemoryTransport.pair();
  const recorder = new RecordingTransport(bridgeSide);
  const clock = { now: 1000 };
  const bridge = new Bridge({
    transport: recorder,
    config: config(),
    logger: new NullLogger(),
    autoTimers: false,
    now: () => clock.now,
  });
  const simulator = new Simulator({
    transport: deviceSide,
    logger: new NullLogger(),
    autoTimers: false,
    ...(caps !== undefined ? { caps } : {}),
  });
  await bridge.start();
  await simulator.start();
  await settle();
  const tick = async (): Promise<void> => {
    clock.now += 50;
    bridge.tick(clock.now);
    await settle();
  };
  return {
    bridge,
    simulator,
    recorder,
    clock,
    tick,
    close: async () => {
      await bridge.stop();
      await simulator.stop();
    },
  };
}

function typesWritten(recorder: RecordingTransport, from: number): string[] {
  return recorder.writes.slice(from).map((line) => {
    try {
      return (JSON.parse(line) as { type?: string }).type ?? '?';
    } catch {
      // The bridge primes the CDC link with a blank line on purpose.
      return 'blank';
    }
  });
}

test('a capable device receives an empty session window and never a burst with state', async () => {
  const h = await harness(SESSIONS_CAPS);
  try {
    for (let i = 0; i < 6; ++i) await h.tick();
    assert.ok(h.simulator.lastSessions, 'sessions frame received');
    assert.equal(h.simulator.lastSessions?.mode, 'auto');
    assert.equal(h.simulator.lastSessions?.total, 0);
    assert.equal(h.simulator.lastSessions?.focus, -1);
    assert.deepEqual(h.simulator.lastSessions?.list, []);
    assert.equal(h.simulator.lastSessions?.clients, 0);

    // Each tick carries at most one of the three bulk frames: the device RX
    // queue is 1024 bytes and a shared burst loses a frame on hardware.
    h.bridge.ingest({ kind: 'session.started', sessionId: 'a', at: h.clock.now });
    h.bridge.ingest({ kind: 'usage', sessionId: 'a', at: h.clock.now, input: 10, output: 2 });
    for (let i = 0; i < 8; ++i) {
      const before = h.recorder.writes.length;
      await h.tick();
      const bulk = typesWritten(h.recorder, before).filter((type) =>
        type === 'state' || type === 'sessions' || type === 'mcp_status',
      );
      assert.ok(bulk.length <= 1, `one bulk frame per tick, saw ${bulk.join(',')}`);
    }
  } finally {
    await h.close();
  }
});

test('a legacy firmware (no sessions.list capability) receives no new frame', async () => {
  const h = await harness();
  try {
    for (let i = 0; i < 6; ++i) await h.tick();
    assert.equal(h.simulator.lastSessions, null);
    const sent = typesWritten(h.recorder, 0);
    assert.equal(sent.includes('sessions'), false);
  } finally {
    await h.close();
  }
});

test('the window carries aliases, per-session tokens and the focus', async () => {
  const h = await harness(SESSIONS_CAPS);
  try {
    h.bridge.ingest({ kind: 'session.started', sessionId: 'a', at: h.clock.now });
    h.bridge.ingest({ kind: 'usage', sessionId: 'a', at: h.clock.now, input: 1200, output: 300 });
    h.bridge.ingest({ kind: 'model', sessionId: 'a', at: h.clock.now, model: 'DeepSeek', agent: 'build' });
    h.bridge.ingest({ kind: 'session.started', sessionId: 'b', at: h.clock.now });
    for (let i = 0; i < 8; ++i) await h.tick();
    const data = h.simulator.lastSessions;
    assert.ok(data);
    assert.equal(data.total, 2);
    assert.equal(data.list.length, 2);
    assert.equal(data.list[0]?.a, 'S01');
    assert.equal(data.list[0]?.m, 'DeepSeek');
    assert.equal(data.list[0]?.k, 3);
    assert.equal(data.list[0]?.ti, 1200);
    assert.equal(data.manual, -1);
    // The focus is the session with a known activity; the second is idle.
    assert.equal(data.list[data.focus]?.a, 'S01');
  } finally {
    await h.close();
  }
});

test('triple switches to the next session and very_long returns to AUTO', async () => {
  const h = await harness(SESSIONS_CAPS);
  try {
    h.bridge.ingest({ kind: 'session.started', sessionId: 'a', at: h.clock.now });
    h.bridge.ingest({ kind: 'phase', sessionId: 'a', at: h.clock.now, status: 'working' });
    h.bridge.ingest({ kind: 'session.started', sessionId: 'b', at: h.clock.now + 1 });
    h.bridge.ingest({ kind: 'phase', sessionId: 'b', at: h.clock.now + 1, status: 'working' });
    for (let i = 0; i < 8; ++i) await h.tick();
    assert.equal(h.simulator.lastSessions?.mode, 'auto');
    const focusBefore = h.simulator.lastSessions?.list[h.simulator.lastSessions.focus]?.a;

    h.simulator.sendInteraction('triple', 6);
    await settle();
    for (let i = 0; i < 4; ++i) await h.tick();
    assert.equal(h.simulator.lastSessions?.mode, 'manual');
    const focusAfter = h.simulator.lastSessions?.list[h.simulator.lastSessions.focus]?.a;
    assert.notEqual(focusAfter, focusBefore);
    assert.equal(h.simulator.lastSessions?.manual, h.simulator.lastSessions?.focus);

    h.simulator.sendInteraction('very_long', 6);
    await settle();
    for (let i = 0; i < 4; ++i) await h.tick();
    assert.equal(h.simulator.lastSessions?.mode, 'auto');
    assert.equal(h.simulator.lastSessions?.manual, -1);
  } finally {
    await h.close();
  }
});

test('the bridge ignores a triple sent by a device without the capability', async () => {
  const h = await harness();
  try {
    h.simulator.sendInteraction('triple', 6);
    await settle();
    for (let i = 0; i < 4; ++i) await h.tick();
    assert.equal(h.simulator.lastSessions, null);
  } finally {
    await h.close();
  }
});

test('a manual pin falls back to AUTO when its session closes', async () => {
  const h = await harness(SESSIONS_CAPS);
  try {
    h.bridge.ingest({ kind: 'session.started', sessionId: 'a', at: h.clock.now });
    h.bridge.ingest({ kind: 'phase', sessionId: 'a', at: h.clock.now, status: 'working' });
    h.bridge.ingest({ kind: 'session.started', sessionId: 'b', at: h.clock.now + 1 });
    for (let i = 0; i < 8; ++i) await h.tick();
    h.simulator.sendInteraction('triple', 6);
    await settle();
    for (let i = 0; i < 4; ++i) await h.tick();
    const pinned = h.simulator.lastSessions?.manual;
    assert.ok(pinned !== undefined && pinned >= 0);
    const alias = h.simulator.lastSessions?.list[pinned]?.a;
    assert.ok(alias);
    const id = alias === 'S01' ? 'a' : 'b';

    h.bridge.ingest({ kind: 'session.closed', sessionId: id, at: h.clock.now + 10 });
    for (let i = 0; i < 6; ++i) await h.tick();
    assert.equal(h.simulator.lastSessions?.mode, 'auto');
    assert.equal(h.simulator.lastSessions?.manual, -1);
  } finally {
    await h.close();
  }
});

test('a detached session stays visible but never takes focus', async () => {
  const h = await harness(SESSIONS_CAPS);
  try {
    h.bridge.ingest({ kind: 'session.started', sessionId: 'a', at: h.clock.now });
    h.bridge.ingest({ kind: 'usage', sessionId: 'a', at: h.clock.now, input: 5, output: 5 });
    h.bridge.ingest({ kind: 'session.started', sessionId: 'b', at: h.clock.now + 1 });
    h.bridge.ingest({ kind: 'phase', sessionId: 'b', at: h.clock.now + 1, status: 'working' });
    h.bridge.ingest({ kind: 'session.detached', sessionId: 'a', at: h.clock.now + 2 });
    for (let i = 0; i < 8; ++i) await h.tick();
    const data = h.simulator.lastSessions;
    assert.ok(data);
    assert.equal(data.total, 2);
    assert.equal(data.active, 1);
    const row = data.list.find((entry) => entry.a === 'S01');
    assert.equal(row?.s, 'offline');
    assert.equal(row?.d, 1);
    assert.notEqual(data.list[data.focus]?.a, 'S01');
  } finally {
    await h.close();
  }
});

test('64 tracked sessions still produce a bounded four-row frame', async () => {
  const h = await harness(SESSIONS_CAPS);
  try {
    for (let i = 0; i < 64; ++i) {
      const id = `bulk-${i}`;
      h.bridge.ingest({ kind: 'session.started', sessionId: id, at: h.clock.now + i });
      h.bridge.ingest({
        kind: 'model',
        sessionId: id,
        at: h.clock.now + i,
        model: 'Model-Name-Long-20ch',
        agent: 'build',
      });
      h.bridge.ingest({
        kind: 'usage',
        sessionId: id,
        at: h.clock.now + i,
        input: 4294967295,
        output: 4294967295,
      });
    }
    for (let i = 0; i < 10; ++i) await h.tick();
    const data = h.simulator.lastSessions;
    assert.ok(data, 'the simulator accepted the frame');
    assert.equal(data.total, 64);
    assert.equal(data.list.length, 4);
    assert.ok((data.tt ?? 0) > 0);
  } finally {
    await h.close();
  }
});

test('window updates are not resent on every heartbeat', async () => {
  const h = await harness(SESSIONS_CAPS);
  try {
    for (let i = 0; i < 6; ++i) await h.tick();
    const countSessions = (): number =>
      typesWritten(h.recorder, 0).filter((type) => type === 'sessions').length;
    const before = countSessions();
    for (let i = 0; i < 10; ++i) await h.tick();
    assert.equal(countSessions(), before, 'an unchanged window is not retransmitted');
  } finally {
    await h.close();
  }
});
