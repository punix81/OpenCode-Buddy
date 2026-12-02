import assert from 'node:assert/strict';
import test from 'node:test';

import { MAX_SESSIONS, SessionRegistry } from '../src/state/registry.js';

function liveRegistry(options: ConstructorParameters<typeof SessionRegistry>[1] = {}): SessionRegistry {
  const registry = new SessionRegistry(5000, options);
  registry.apply({ kind: 'opencode.connected', at: 0 });
  return registry;
}

function start(registry: SessionRegistry, id: string, at: number): void {
  registry.apply({ kind: 'session.started', sessionId: id, at });
}

function activate(registry: SessionRegistry, id: string, at: number): void {
  start(registry, id, at);
  registry.apply({ kind: 'phase', sessionId: id, at: at + 1, status: 'working' });
}

function fill(registry: SessionRegistry): void {
  for (let i = 1; i <= MAX_SESSIONS; ++i) activate(registry, `s${i}`, 1000 + i * 10);
}

test('the 65th session evicts a detached row before a live one', () => {
  const evicted: string[] = [];
  const registry = liveRegistry({ onEvict: (id) => evicted.push(id) });
  fill(registry);
  registry.apply({ kind: 'session.detached', sessionId: 's1', at: 2000 });

  start(registry, 'new', 3000);
  assert.equal(registry.list().length, MAX_SESSIONS);
  assert.deepEqual(evicted, ['s1']);
  assert.equal(registry.list().find((row) => row.id === 'new')?.alias, 'S01');
  assert.ok(!registry.list().some((row) => row.id === 's1'));
});

test('when no row is detached the oldest terminal row is evicted next', () => {
  const evicted: string[] = [];
  const registry = liveRegistry({ onEvict: (id) => evicted.push(id) });
  fill(registry);
  registry.apply({ kind: 'execution.succeeded', sessionId: 's2', at: 2000 });

  start(registry, 'new', 3000);
  assert.deepEqual(evicted, ['s2']);
  assert.ok(!registry.list().some((row) => row.id === 's2'));
});

test('an active row is not evicted while an inactive one exists', () => {
  const evicted: string[] = [];
  const registry = liveRegistry({ onEvict: (id) => evicted.push(id) });
  fill(registry);
  registry.apply({ kind: 'session.idle', sessionId: 's3', at: 2000 });

  start(registry, 'new', 3000);
  assert.deepEqual(evicted, ['s3']);
  assert.ok(!registry.list().some((row) => row.id === 's3'));
});

test('all rows indispensable: the new session is dropped and saturation is counted', () => {
  const saturated: string[] = [];
  const registry = liveRegistry({ onSaturated: (id) => saturated.push(id) });
  fill(registry);

  start(registry, 'new', 3000);
  assert.equal(registry.list().length, MAX_SESSIONS);
  assert.equal(registry.saturated, 1);
  assert.deepEqual(saturated, ['new']);
  assert.ok(!registry.list().some((row) => row.id === 'new'));
});

test('the manually selected session is never an eviction candidate', () => {
  const exhausted: string[] = [];
  const registry = liveRegistry({ onSaturated: (id) => exhausted.push(id) });
  start(registry, 'pin', 1000);
  activate(registry, 'x', 1001);
  registry.nextFocus(1100);
  for (let i = 1; i <= MAX_SESSIONS - 2; ++i) activate(registry, `a${i}`, 2000 + i);

  start(registry, 'new', 3000);
  assert.equal(registry.list().length, MAX_SESSIONS);
  assert.ok(registry.list().some((row) => row.id === 'pin'));
  assert.equal(registry.saturated, 1);
  assert.deepEqual(exhausted, ['new']);
});

test('a row with a pending interaction is never evicted', () => {
  const evicted: string[] = [];
  const registry = liveRegistry({ onEvict: (id) => evicted.push(id) });
  fill(registry);
  registry.apply({ kind: 'session.idle', sessionId: 's1', at: 2000 });
  registry.apply({ kind: 'permission.asked', sessionId: 's1', at: 2001 });
  registry.apply({ kind: 'session.idle', sessionId: 's2', at: 2002 });

  start(registry, 'new', 3000);
  assert.deepEqual(evicted, ['s2']);
  assert.ok(registry.list().some((row) => row.id === 's1'));
});

test('256 creations keep 64 unique S01..S64 aliases and the metrics in sync', () => {
  const evicted: string[] = [];
  const registry = liveRegistry({ onEvict: (id) => evicted.push(id) });
  for (let i = 0; i < 256; ++i) {
    const id = `s${i}`;
    start(registry, id, 1000 + i);
    registry.apply({ kind: 'usage', sessionId: id, at: 1000 + i, input: 1 });
  }

  const rows = registry.list();
  assert.equal(rows.length, MAX_SESSIONS);
  assert.equal(evicted.length, 256 - MAX_SESSIONS);
  const aliases = rows.map((row) => row.alias);
  assert.equal(new Set(aliases).size, MAX_SESSIONS);
  for (const alias of aliases) {
    assert.match(alias, /^S(0[1-9]|[1-5][0-9]|6[0-4])$/);
  }
  // Every live row still owns one unit; evicted sessions left the ledger.
  assert.equal(registry.metricsSnapshot().tokens.input, MAX_SESSIONS);
});

test('a saturated registry stops at 64 even when every row has a pending prompt', () => {
  const registry = liveRegistry();
  for (let i = 0; i < 300; ++i) {
    registry.apply({ kind: 'permission.asked', sessionId: `s${i}`, at: 1000 + i });
  }
  assert.equal(registry.list().length, MAX_SESSIONS);
  assert.equal(registry.saturated, 300 - MAX_SESSIONS);
});

const ctx = (now: number) => ({
  now,
  bridge: 'ready' as const,
  source: 'live' as const,
  bridgeVersion: '0.2.0',
  protocol: 1,
});

test('MCP snapshots are per peer and follow the focused session owner', () => {
  const registry = liveRegistry();
  registry.apply({
    kind: 'mcp.status', at: 1000, online: 1, total: 2,
    servers: [{ alias: 'MCP-1', status: 'connected' }], peer: 1,
  });
  registry.apply({
    kind: 'mcp.status', at: 1000, online: 3, total: 4,
    servers: [
      { alias: 'MCP-1', status: 'connected' },
      { alias: 'MCP-2', status: 'connected' },
      { alias: 'MCP-3', status: 'failed' },
    ], peer: 2,
  });
  registry.apply({ kind: 'session.started', sessionId: 'a', at: 1000 });
  registry.apply({ kind: 'session.peer', sessionId: 'a', at: 1000, client: 'cli', peer: 1 });
  registry.apply({ kind: 'session.started', sessionId: 'b', at: 1001 });
  registry.apply({ kind: 'session.peer', sessionId: 'b', at: 1001, client: 'cli', peer: 2 });
  registry.apply({ kind: 'phase', sessionId: 'b', at: 1002, status: 'working' });

  // AUTO follows the working session b, owned by peer 2.
  let state = registry.snapshot(ctx(1100));
  assert.equal(state.mcp?.online, 3);
  assert.equal(state.mcp?.total, 4);

  // A permission on a (peer 1) takes the focus; the MCP view follows it.
  registry.apply({ kind: 'permission.asked', sessionId: 'a', at: 1200 });
  state = registry.snapshot(ctx(1300));
  assert.equal(state.mcp?.online, 1);
  assert.equal(state.mcp?.total, 2);

  // Unknown is not another peer's data and is not 0/0.
  registry.clearMcp(1);
  state = registry.snapshot(ctx(1400));
  assert.equal(state.mcp, undefined);
});

test('with no focus, a single peer MCP is shown and two peers are ambiguous', () => {
  const registry = liveRegistry();
  registry.apply({
    kind: 'mcp.status', at: 1000, online: 1, total: 1,
    servers: [{ alias: 'MCP-1', status: 'connected' }], peer: 1,
  });
  registry.apply({
    kind: 'mcp.status', at: 1000, online: 2, total: 2,
    servers: [{ alias: 'MCP-1', status: 'connected' }], peer: 2,
  });
  assert.equal(registry.snapshot(ctx(1100)).mcp, undefined, 'two peers are ambiguous');
  registry.clearMcp(2);
  assert.equal(registry.snapshot(ctx(1200)).mcp?.online, 1, 'one peer is unambiguous');
});

test('offline OpenCode clears every per-peer MCP view', () => {
  const registry = liveRegistry();
  registry.apply({
    kind: 'mcp.status', at: 1000, online: 1, total: 1,
    servers: [{ alias: 'MCP-1', status: 'connected' }], peer: 1,
  });
  registry.apply({ kind: 'opencode.offline', at: 1100 });
  assert.equal(registry.snapshot(ctx(1200)).mcp, undefined);
});

test('64 concurrent sessions with distinct sub-agent tool calls stay bounded', () => {
  const registry = liveRegistry();
  for (let i = 0; i < MAX_SESSIONS; ++i) {
    const id = `s${i}`;
    activate(registry, id, 1000 + i);
    registry.apply({
      kind: 'tool.started',
      sessionId: id,
      at: 2000 + i,
      toolId: `tool-${i}`,
      messageId: `child-${i}`,
      category: 'other',
    });
    registry.apply({
      kind: 'tool.succeeded',
      sessionId: id,
      at: 3000 + i,
      toolId: `tool-${i}`,
      messageId: `child-${i}`,
      category: 'other',
    });
  }
  const rows = registry.list();
  assert.equal(rows.length, MAX_SESSIONS);
  assert.equal(new Set(rows.map((row) => row.alias)).size, MAX_SESSIONS);
  // A child call annotates its parent session; it never creates a new row.
  assert.equal(registry.metricsSnapshot().tools.success, MAX_SESSIONS);
});
