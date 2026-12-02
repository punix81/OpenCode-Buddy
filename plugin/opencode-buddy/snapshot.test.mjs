// Snapshot reconciliation regressions:
//  - every session returned by the list gets its permissions restored, not an
//    arbitrary first eight;
//  - a degraded event source triggers a fresh snapshot on resubscription.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import plugin from './index.js';

const OWN = '/work/project-a';

function eventQueue() {
  const queue = [];
  let pending = null;
  let ended = false;
  const iterator = {
    [Symbol.asyncIterator]() {
      return this;
    },
    next() {
      if (queue.length > 0) return Promise.resolve({ value: queue.shift(), done: false });
      if (ended) return Promise.resolve({ value: undefined, done: true });
      return new Promise((resolve) => {
        pending = resolve;
      });
    },
    return() {
      ended = true;
      if (pending !== null) {
        const resolve = pending;
        pending = null;
        resolve({ value: undefined, done: true });
      }
      return Promise.resolve({ value: undefined, done: true });
    },
  };
  return {
    iterator,
    end() {
      void iterator.return();
    },
  };
}

async function harness() {
  const dir = await mkdtemp(join(tmpdir(), 'buddy-snapshot-'));
  const previous = process.env.OPENCODE_BUDDY_RUNTIME_DIR;
  process.env.OPENCODE_BUDDY_RUNTIME_DIR = dir;
  const frames = [];
  const waiters = [];
  const source = createServer((socket) => {
    let buffer = '';
    socket.setEncoding('utf8');
    socket.on('data', (chunk) => {
      buffer += chunk;
      let index = buffer.indexOf('\n');
      while (index >= 0) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        index = buffer.indexOf('\n');
        if (line.length === 0) continue;
        try {
          frames.push(JSON.parse(line));
        } catch {
          continue;
        }
        for (const waiter of waiters.slice()) {
          if (waiter()) waiters.splice(waiters.indexOf(waiter), 1);
        }
      }
    });
  });
  const waitFor = (predicate, ms = 4000) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('expected frame was not received')), ms);
      const attempt = () => {
        if (!predicate()) return false;
        clearTimeout(timer);
        resolve(undefined);
        return true;
      };
      if (!attempt()) waiters.push(attempt);
    });

  await writeFile(join(dir, 'token'), `${'a'.repeat(64)}\n`);
  await new Promise((resolve) => source.listen(join(dir, 'bridge.sock'), resolve));
  return {
    dir,
    frames,
    waitFor,
    async close() {
      await new Promise((resolve) => source.close(resolve));
      if (previous === undefined) delete process.env.OPENCODE_BUDDY_RUNTIME_DIR;
      else process.env.OPENCODE_BUDDY_RUNTIME_DIR = previous;
      await rm(dir, { recursive: true, force: true });
    },
  };
}

const syncFrames = (frames) =>
  frames.filter((frame) => frame.type === 'event' && frame.event?.kind === 'permission.sync');

test('permissions are restored for every session in the snapshot, not only eight', async () => {
  const h = await harness();
  const events = eventQueue();
  const sessions = Array.from({ length: 20 }, (_, index) => ({
    id: `ses_${index}`,
    location: { directory: OWN },
    time: { updated: Date.now() },
  }));
  let stop = null;
  try {
    stop = await plugin.setup({
      location: { directory: OWN },
      app: { name: 'test', version: '0.0.0' },
      event: { subscribe: () => events.iterator },
      session: { list: async () => ({ data: sessions }) },
      mcp: { list: async () => ({ data: [] }) },
      permission: {
        list: async ({ sessionID }) => ({ data: [{ id: `p_${sessionID}`, sessionID }] }),
      },
    });
    await h.waitFor(() => h.frames.some((frame) => frame.type === 'hello'));
    await h.waitFor(() => syncFrames(h.frames).length >= 20);

    const syncs = syncFrames(h.frames);
    assert.equal(syncs.length, 20, 'one permission.sync per snapshot session');
    const restored = new Set(syncs.map((frame) => frame.event.sessionId));
    for (const session of sessions) assert.ok(restored.has(session.id), session.id);
    for (const frame of syncs) {
      assert.deepEqual(frame.event.requestIds, [`p_${frame.event.sessionId}`]);
    }
  } finally {
    if (stop !== null) await stop();
    events.end();
    await h.close();
  }
});

test('a degraded source takes a fresh snapshot when its subscription recovers', async () => {
  const h = await harness();
  const first = eventQueue();
  const second = eventQueue();
  let subscriptions = 0;
  let listCalls = 0;
  let stop = null;
  try {
    stop = await plugin.setup({
      location: { directory: OWN },
      app: { name: 'test', version: '0.0.0' },
      event: {
        subscribe: () => {
          subscriptions += 1;
          return subscriptions === 1 ? first.iterator : second.iterator;
        },
      },
      session: {
        list: async () => {
          listCalls += 1;
          const data = [{ id: 'ses_a', location: { directory: OWN }, time: { updated: Date.now() } }];
          if (listCalls >= 2) {
            data.push({ id: 'ses_b', location: { directory: OWN }, time: { updated: Date.now() } });
          }
          return { data };
        },
      },
      mcp: { list: async () => ({ data: [] }) },
      permission: {
        list: async ({ sessionID }) => ({ data: [{ id: `p_${sessionID}`, sessionID }] }),
      },
    });
    await h.waitFor(() => h.frames.some((frame) => frame.type === 'hello'));
    await h.waitFor(() =>
      syncFrames(h.frames).some((frame) => frame.event.sessionId === 'ses_a'),
    );

    first.end();
    await h.waitFor(() =>
      h.frames.some((frame) => frame.type === 'source' && frame.status === 'degraded'),
    );
    await h.waitFor(
      () => syncFrames(h.frames).some((frame) => frame.event.sessionId === 'ses_b'),
      5000,
    );
    assert.ok(listCalls >= 2, `snapshot calls=${listCalls}`);
    assert.ok(subscriptions >= 2, `subscriptions=${subscriptions}`);
  } finally {
    if (stop !== null) await stop();
    second.end();
    await h.close();
  }
});
