import assert from 'node:assert/strict';
import test from 'node:test';

import { FocusPolicy } from '../src/state/focus.js';
import { newSession, type SessionState } from '../src/state/types.js';
import { effectiveStatus } from '../src/state/reducer.js';

function session(
  id: string,
  aliasIndex: number,
  updatedAt: number,
  overrides: Partial<SessionState> = {},
): SessionState {
  const created = newSession(id, updatedAt, `S${String(aliasIndex).padStart(2, '0')}`, aliasIndex);
  return { ...created, ...overrides };
}

function permissions(count = 1): Partial<SessionState> {
  return { pendingPermissions: count };
}

test('AUTO follows the priority ladder, not insertion order', () => {
  const policy = new FocusPolicy(5000);
  const sessions = [
    session('a', 1, 100, { status: 'working' }),
    session('b', 2, 50, { status: 'generating', pendingPermissions: 1 }),
  ];
  const decision = policy.decide(sessions, 1000);
  assert.equal(decision.mode, 'auto');
  // The pending permission outranks a working session even though it is older.
  assert.equal(decision.focusId, 'b');
  assert.equal(effectiveStatus(sessions[1]!, 1000), 'permission_required');
});

test('AUTO holds an equal-priority change for focusHoldMs, then switches', () => {
  const policy = new FocusPolicy(5000);
  let sessions = [session('a', 1, 100, { status: 'working' })];
  assert.equal(policy.decide(sessions, 1000).focusId, 'a');

  sessions = [
    session('a', 1, 100, { status: 'working' }),
    session('b', 2, 2000, { status: 'working' }),
  ];
  // One second later the hold has not expired: the screen must not flap.
  assert.equal(policy.decide(sessions, 2000).focusId, 'a');
  assert.equal(policy.decide(sessions, 5999).focusId, 'a');
  assert.equal(policy.decide(sessions, 6000).focusId, 'b');
});

test('a pending permission bypasses the hold immediately', () => {
  const policy = new FocusPolicy(5000);
  let sessions = [session('a', 1, 100, { status: 'working' })];
  assert.equal(policy.decide(sessions, 1000).focusId, 'a');

  sessions = [
    session('a', 1, 100, { status: 'working' }),
    session('b', 2, 1200, { status: 'working', ...permissions() }),
  ];
  assert.equal(policy.decide(sessions, 1300).focusId, 'b');
});

test('a finished focus yields to an active session at once', () => {
  const policy = new FocusPolicy(60000);
  let sessions = [session('a', 1, 100, { status: 'working' })];
  assert.equal(policy.decide(sessions, 1000).focusId, 'a');

  sessions = [
    session('a', 1, 100, { status: 'success', terminalAt: 1500 }),
    session('b', 2, 1400, { status: 'thinking' }),
  ];
  assert.equal(policy.decide(sessions, 1600).focusId, 'b');
});

test('equal priority and equal recency fall back to the stable alias', () => {
  const policy = new FocusPolicy(0);
  const sessions = [
    session('z', 2, 100, { status: 'working' }),
    session('a', 1, 100, { status: 'working' }),
  ];
  assert.equal(policy.decide(sessions, 1000).focusId, 'a');
});

test('MANUAL pins the selection and survives another session pending', () => {
  const policy = new FocusPolicy(5000);
  // `a` is the AUTO focus (most recently updated at equal priority); the
  // triple selects the next session in alias order, which is `b`.
  const sessions = [
    session('a', 1, 200, { status: 'working' }),
    session('b', 2, 100, { status: 'working' }),
  ];
  policy.decide(sessions, 1000);
  policy.nextSession(sessions, 1000);
  let decision = policy.decide(sessions, 1100);
  assert.equal(decision.mode, 'manual');
  assert.equal(decision.focusId, 'b');
  assert.equal(decision.manualId, 'b');

  const withPrompt = [
    session('a', 1, 1200, { status: 'working', ...permissions() }),
    session('b', 2, 200, { status: 'working' }),
  ];
  decision = policy.decide(withPrompt, 1300);
  assert.equal(decision.focusId, 'a');
  assert.equal(decision.manualId, 'b');
  assert.equal(decision.override, true);

  // Resolving the prompt restores the manual selection without another tap.
  decision = policy.decide(sessions, 1400);
  assert.equal(decision.focusId, 'b');
  assert.equal(decision.override, false);
});

test('a manual selection that disappears falls back to AUTO', () => {
  const policy = new FocusPolicy(5000);
  let sessions = [
    session('a', 1, 200, { status: 'working' }),
    session('b', 2, 100, { status: 'working' }),
  ];
  policy.decide(sessions, 1000);
  policy.nextSession(sessions, 1000);
  assert.equal(policy.mode, 'manual');

  sessions = [session('a', 1, 300, { status: 'working' })];
  const decision = policy.decide(sessions, 1200);
  assert.equal(decision.mode, 'auto');
  assert.equal(decision.focusId, 'a');
  assert.equal(decision.manualId, null);
});

test('a detached session never takes focus and never stays pinned', () => {
  const policy = new FocusPolicy(5000);
  const sessions = [
    session('a', 1, 100, { status: 'offline', disconnected: true }),
    session('b', 2, 200, { status: 'working' }),
  ];
  assert.equal(policy.decide(sessions, 1000).focusId, 'b');
});

test('triple cycles AUTO -> MANUAL -> next -> AUTO after the last session', () => {
  const policy = new FocusPolicy(5000);
  const sessions = [
    session('a', 1, 100, { status: 'working' }),
    session('b', 2, 90, { status: 'idle' }),
    session('c', 3, 80, { status: 'idle' }),
  ];
  assert.equal(policy.decide(sessions, 1000).focusId, 'a');
  // AUTO: the next session after the current focus, and MANUAL on it.
  assert.equal(policy.nextSession(sessions, 1000).focusId, 'b');
  assert.equal(policy.mode, 'manual');
  assert.equal(policy.nextSession(sessions, 1000).focusId, 'c');
  // After the last row the cycle returns to AUTO: the documented way back.
  const decision = policy.nextSession(sessions, 1000);
  assert.equal(decision.mode, 'auto');
  assert.equal(decision.manualId, null);
});

test('a single session makes the triple gesture a no-op in AUTO', () => {
  const policy = new FocusPolicy(5000);
  const sessions = [session('a', 1, 100, { status: 'working' })];
  policy.decide(sessions, 1000);
  const decision = policy.nextSession(sessions, 1000);
  assert.equal(decision.mode, 'auto');
  assert.equal(decision.focusId, 'a');
});

test('reset (device preference reset, bridge restart) returns to AUTO', () => {
  const policy = new FocusPolicy(5000);
  const sessions = [
    session('a', 1, 100, { status: 'working' }),
    session('b', 2, 90, { status: 'idle' }),
  ];
  policy.decide(sessions, 1000);
  policy.nextSession(sessions, 1000);
  assert.equal(policy.mode, 'manual');
  const decision = policy.reset(2000, sessions);
  assert.equal(decision.mode, 'auto');
  assert.equal(decision.manualId, null);
  assert.equal(policy.mode, 'auto');
});

test('MANUAL keeps a permission on the pinned session over a question elsewhere', () => {
  const policy = new FocusPolicy(5000);
  const sessions = [
    session('a', 1, 200, { status: 'working' }),
    session('b', 2, 100, { status: 'working' }),
  ];
  policy.decide(sessions, 1000);
  policy.nextSession(sessions, 1000);

  const pending = [
    session('a', 1, 300, { status: 'working', pendingQuestions: 1 }),
    session('b', 2, 200, { status: 'working', pendingPermissions: 1 }),
  ];
  const decision = policy.decide(pending, 1300);
  assert.equal(decision.mode, 'manual');
  assert.equal(decision.manualId, 'b');
  assert.equal(decision.focusId, 'b', 'the pinned permission is not replaced by a question');
  assert.equal(decision.override, false);
});

test('a higher-priority permission elsewhere overrides a question on the pin', () => {
  const policy = new FocusPolicy(5000);
  const sessions = [
    session('a', 1, 200, { status: 'working' }),
    session('b', 2, 100, { status: 'working' }),
  ];
  policy.decide(sessions, 1000);
  policy.nextSession(sessions, 1000);

  const pending = [
    session('a', 1, 300, { status: 'working', pendingPermissions: 1 }),
    session('b', 2, 200, { status: 'working', pendingQuestions: 1 }),
  ];
  const decision = policy.decide(pending, 1300);
  assert.equal(decision.manualId, 'b');
  assert.equal(decision.focusId, 'a');
  assert.equal(decision.override, true);
});

test('two permissions: the manual pin wins an equal priority deterministically', () => {
  const policy = new FocusPolicy(5000);
  const sessions = [
    session('a', 1, 200, { status: 'working' }),
    session('b', 2, 100, { status: 'working' }),
  ];
  policy.decide(sessions, 1000);
  policy.nextSession(sessions, 1000);

  const pending = [
    session('a', 1, 300, { status: 'working', pendingPermissions: 1 }),
    session('b', 2, 400, { status: 'working', pendingPermissions: 1 }),
  ];
  const decision = policy.decide(pending, 1300);
  assert.equal(decision.focusId, 'b');
  assert.equal(decision.manualId, 'b');
  assert.equal(decision.override, false);
});

test('resolving the interactions restores the manual pin without another gesture', () => {
  const policy = new FocusPolicy(5000);
  const sessions = [
    session('a', 1, 200, { status: 'working' }),
    session('b', 2, 100, { status: 'working' }),
  ];
  policy.decide(sessions, 1000);
  policy.nextSession(sessions, 1000);

  const override = [
    session('a', 1, 300, { status: 'working', pendingPermissions: 1 }),
    session('b', 2, 200, { status: 'working' }),
  ];
  assert.equal(policy.decide(override, 1300).focusId, 'a');
  assert.equal(policy.decide(sessions, 1400).focusId, 'b');
  assert.equal(policy.decide(sessions, 1500).override, false);
});
