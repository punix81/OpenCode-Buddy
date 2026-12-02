import assert from 'node:assert/strict';
import test from 'node:test';

import { PrivacyFilter } from '../src/privacy/privacy.js';
import { encodeMessage } from '../src/protocol/codec.js';
import { SESSIONS_WINDOW, type SessionsData } from '../src/protocol/types.js';
import { DEFAULT_FOCUS_HOLD_MS, FocusPolicy, type FocusDecision } from '../src/state/focus.js';
import { buildSessions } from '../src/state/sessions.js';
import { newSession, type SessionState } from '../src/state/types.js';

function session(
  index: number,
  updatedAt: number,
  overrides: Partial<SessionState> = {},
): SessionState {
  const state = newSession(
    `ses_${index}`,
    updatedAt,
    `S${String(index).padStart(2, '0')}`,
    index,
  );
  return { ...state, ...overrides };
}

function tokens(input: number | null, output: number | null): Partial<SessionState> {
  return {
    tokens: {
      input,
      output,
      reasoning: null,
      cacheRead: null,
      cacheWrite: null,
      available: input !== null || output !== null,
    },
  };
}

function decision(overrides: Partial<FocusDecision> = {}): FocusDecision {
  return { mode: 'auto', focusId: null, manualId: null, override: false, ...overrides };
}

test('the window follows the focus and never exceeds four rows', () => {
  const sessions = Array.from({ length: 10 }, (_, i) =>
    session(i + 1, i * 10, { status: 'working', ...tokens(100, 50) }),
  );
  const data = buildSessions(sessions, decision({ focusId: 'ses_6' }), 2, 1000);
  assert.equal(data.total, 10);
  assert.equal(data.list.length, SESSIONS_WINDOW);
  assert.deepEqual(
    data.list.map((row) => row.a),
    ['S05', 'S06', 'S07', 'S08'],
  );
  assert.equal(data.focus, 1);
  assert.equal(data.clients, 2);
});

test('focus at the beginning keeps the window anchored at S01', () => {
  const sessions = Array.from({ length: 6 }, (_, i) =>
    session(i + 1, i * 10, { status: 'idle' }),
  );
  const data = buildSessions(sessions, decision({ focusId: 'ses_1' }), 1, 1000);
  assert.deepEqual(
    data.list.map((row) => row.a),
    ['S01', 'S02', 'S03', 'S04'],
  );
  assert.equal(data.focus, 0);
});

test('per-session tokens are only reported when both counters are known', () => {
  const sessions = [
    session(1, 10, { status: 'working', ...tokens(1200, 300) }),
    session(2, 20, { status: 'idle', ...tokens(50, null) }),
    session(3, 30, { status: 'idle' }),
  ];
  const data = buildSessions(sessions, decision({ focusId: 'ses_1' }), 1, 1000);
  assert.equal(data.list[0]?.k, 3);
  assert.equal(data.list[0]?.ti, 1200);
  assert.equal(data.list[0]?.to, 300);
  assert.equal(data.list[1]?.k, undefined);
  assert.equal(data.list[1]?.ti, undefined);
  assert.equal(data.list[2]?.k, undefined);
});

test('the cumulative total is the sum of tracked sessions and marks a partial sum', () => {
  const sessions = [
    session(1, 10, { status: 'working', ...tokens(1200, 300) }),
    session(2, 20, { status: 'idle', ...tokens(700, 100) }),
    session(3, 30, { status: 'idle' }),
  ];
  const data = buildSessions(sessions, decision({ focusId: 'ses_1' }), 1, 1000);
  assert.equal(data.tt, 2300);
  assert.equal(data.tp, 1);
});

test('a fully known set is not marked partial', () => {
  const sessions = [session(1, 10, { status: 'working', ...tokens(1, 2) })];
  const data = buildSessions(sessions, decision({ focusId: 'ses_1' }), 1, 1000);
  assert.equal(data.tt, 3);
  assert.equal(data.tp, 0);
});

test('no known token omits the total instead of showing zero', () => {
  const sessions = [session(1, 10, { status: 'working' })];
  const data = buildSessions(sessions, decision({ focusId: 'ses_1' }), 1, 1000);
  assert.equal('tt' in data, false);
});

test('a detached session is offline, never active, and still counted', () => {
  const sessions = [
    session(1, 10, {
      status: 'offline',
      disconnected: true,
      detachedAt: 900,
      ...tokens(40, 2),
    }),
    session(2, 20, { status: 'working', ...tokens(10, 5) }),
  ];
  const data = buildSessions(sessions, decision({ focusId: 'ses_2' }), 1, 1000);
  assert.equal(data.total, 2);
  assert.equal(data.active, 1);
  assert.equal(data.list[0]?.s, 'offline');
  assert.equal(data.list[0]?.d, 1);
  assert.equal(data.tt, 57);
});

test('manual focus points into the window or is -1 outside it', () => {
  const sessions = Array.from({ length: 10 }, (_, i) =>
    session(i + 1, i * 10, { status: 'working' }),
  );
  const inside = buildSessions(
    sessions,
    decision({ focusId: 'ses_7', manualId: 'ses_6', mode: 'manual' }),
    1,
    1000,
  );
  assert.equal(inside.mode, 'manual');
  assert.equal(inside.focus, 1);
  assert.equal(inside.manual, 0);

  const outside = buildSessions(
    sessions,
    decision({ focusId: 'ses_7', manualId: 'ses_1', mode: 'manual' }),
    1,
    1000,
  );
  assert.equal(outside.manual, -1);
});

test('the override flag travels with the focus decision', () => {
  const sessions = [session(1, 10, { status: 'working' })];
  const data = buildSessions(
    sessions,
    decision({ focusId: 'ses_1', manualId: 'ses_1', mode: 'manual', override: true }),
    1,
    1000,
  );
  assert.equal(data.ov, 1);
});

test('an empty registry produces an empty, valid window', () => {
  const data = buildSessions([], decision(), 0, 1000);
  assert.equal(data.total, 0);
  assert.equal(data.active, 0);
  assert.equal(data.focus, -1);
  assert.equal(data.manual, -1);
  assert.deepEqual(data.list, []);
});

test('a full four-row window with long models stays inside the line bound', () => {
  const sessions = Array.from({ length: 8 }, (_, i) =>
    session(i + 1, i * 10, {
      status: 'working',
      pendingPermissions: 1,
      model: 'M'.repeat(20),
      ...tokens(4294967295, 4294967295),
    }),
  );
  const data = buildSessions(sessions, decision({ focusId: 'ses_4' }), 8, 1000);
  const line = encodeMessage({ v: 1, type: 'sessions', seq: 2147483647, data });
  assert.ok(Buffer.byteLength(line, 'utf8') + 1 <= 2048);
  assert.equal(data.list.length, 4);
});

test('the policy and the projection agree on the same focus', () => {
  const policy = new FocusPolicy(DEFAULT_FOCUS_HOLD_MS);
  const sessions = [
    session(1, 100, { status: 'working' }),
    session(2, 200, { status: 'working' }),
  ];
  const first = policy.decide(sessions, 1000);
  const data: SessionsData = buildSessions(sessions, first, 1, 1000);
  assert.equal(data.list[data.focus]?.a, 'S02');
});

test('the outbound projection drops an alias outside S01..S64', () => {
  const filter = new PrivacyFilter();
  const input: SessionsData = {
    mode: 'auto',
    total: 2,
    active: 0,
    clients: 1,
    focus: 1,
    list: [
      { a: 'S65', s: 'idle' },
      { a: 'S02', s: 'working' },
    ],
  };
  const output = filter.projectSessions(input);
  assert.deepEqual(output.list.map((row) => row.a), ['S02']);
  assert.equal(output.focus, 0);
});
