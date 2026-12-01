// Regression: a session learned from a located event must accept the
// location-less terminal event that follows it. Before this test, ownership was
// recorded only for `session.created` (which the policy rejects without a
// location) and for the connect-time snapshot; a session that missed the
// snapshot stayed GENERATING forever because `session.execution.succeeded` was
// silently dropped by the ownership filter.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import plugin from './index.js';

const OWN = '/work/project-a';
const SESSION = 'ses_0f5c1a2b3c4d5e6f7a8b9c0d';

// Async iterable the test pushes events into, standing in for
// ctx.event.subscribe(). It resolves a pending next() as soon as an event is
// pushed and ends cleanly when the plugin aborts its subscription.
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
    push(value) {
      if (ended) return;
      if (pending !== null) {
        const resolve = pending;
        pending = null;
        resolve({ value, done: false });
        return;
      }
      queue.push(value);
    },
    end() {
      void iterator.return();
    },
  };
}

test('a located phase event establishes ownership for a later location-less success', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'buddy-ownership-'));
  const previous = process.env.OPENCODE_BUDDY_RUNTIME_DIR;
  process.env.OPENCODE_BUDDY_RUNTIME_DIR = dir;

  const events = eventQueue();
  const frames = [];
  const waiters = [];
  let stop = null;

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

  const waitFor = (predicate, ms = 3000) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('expected frame was not received')), ms);
      const attempt = () => {
        const found = frames.find(predicate);
        if (found === undefined) return false;
        clearTimeout(timer);
        resolve(found);
        return true;
      };
      if (!attempt()) waiters.push(attempt);
    });

  try {
    await writeFile(join(dir, 'token'), `${'a'.repeat(64)}\n`);
    await new Promise((resolve) => source.listen(join(dir, 'bridge.sock'), resolve));

    const ctx = {
      location: { directory: OWN },
      app: { name: 'test', version: '0.0.0' },
      event: { subscribe: () => events.iterator },
      // The snapshot runs successfully but returns no session: the plugin must
      // still learn ownership from the first located event it accepts.
      session: { list: async () => ({ data: [] }) },
      mcp: { list: async () => ({ data: [] }) },
      permission: { list: async () => ({ data: [] }) },
    };

    stop = await plugin.setup(ctx);
    await waitFor((frame) => frame.type === 'hello');

    events.push({
      type: 'session.step.first-token',
      created: Date.now(),
      location: { directory: OWN },
      data: { sessionID: SESSION },
    });
    events.push({
      type: 'session.execution.succeeded',
      created: Date.now() + 1,
      data: { sessionID: SESSION },
    });

    const forwarded = await waitFor(
      (frame) => frame.type === 'event' && frame.event?.kind === 'execution.succeeded',
    );
    assert.equal(forwarded.event.sessionId, SESSION);
  } finally {
    if (stop !== null) await stop();
    events.end();
    await new Promise((resolve) => source.close(resolve));
    if (previous === undefined) delete process.env.OPENCODE_BUDDY_RUNTIME_DIR;
    else process.env.OPENCODE_BUDDY_RUNTIME_DIR = previous;
    await rm(dir, { recursive: true, force: true });
  }
});
