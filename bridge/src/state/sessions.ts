import {
  SESSIONS_WINDOW,
  type SessionListEntry,
  type SessionsData,
} from '../protocol/types.js';
import type { FocusDecision } from './focus.js';
import { effectiveStatus, isActiveStatus } from './reducer.js';
import type { SessionState } from './types.js';

// Ledger for the cumulative total. It is the sum of every tracked session that
// reports both counters, never the focus session's context occupancy. A session
// with an unknown counter makes the sum partial, which the device renders as
// "≥": an unknown value is never silently turned into zero.
interface Ledger {
  known: boolean;
  partial: boolean;
  total: number;
}

function ledgerOf(sessions: readonly SessionState[]): Ledger {
  let total = 0;
  let known = 0;
  let unknown = 0;
  for (const session of sessions) {
    const { input, output } = session.tokens;
    if (session.tokens.available && input !== null && output !== null) {
      total += input + output;
      ++known;
    } else {
      ++unknown;
    }
  }
  return {
    known: known > 0,
    partial: unknown > 0,
    // 64 sessions x 2 x 2^32 stay far below 2^53; the bound is enforced anyway.
    total: Math.min(total, Number.MAX_SAFE_INTEGER),
  };
}

function entryOf(session: SessionState, now: number): SessionListEntry {
  const status = session.disconnected ? 'offline' : effectiveStatus(session, now);
  const entry: SessionListEntry = { a: session.alias, s: status };
  if (session.model !== null) entry.m = session.model;
  const { input, output } = session.tokens;
  if (session.tokens.available && input !== null && output !== null) {
    entry.k = 3;
    entry.ti = input;
    entry.to = output;
  }
  if (session.disconnected) entry.d = 1;
  return entry;
}

// Builds the bounded window sent to the device. Four rows max: the firmware
// draws three and keeps the fourth so the window can slide around the focus
// without a refetch. `total` still reports every tracked session, so nothing is
// capped at three in the bridge.
export function buildSessions(
  sessions: readonly SessionState[],
  decision: FocusDecision,
  clients: number,
  now: number,
): SessionsData {
  const ordered = [...sessions].sort((left, right) => left.aliasIndex - right.aliasIndex);
  const total = Math.min(ordered.length, 255);
  const focusIndex = ordered.findIndex((session) => session.id === decision.focusId);

  let start = 0;
  if (focusIndex >= 0 && ordered.length > SESSIONS_WINDOW) {
    start = Math.max(0, Math.min(focusIndex - 1, ordered.length - SESSIONS_WINDOW));
  }
  const window = ordered.slice(start, start + SESSIONS_WINDOW);

  let active = 0;
  for (const session of ordered) {
    if (session.disconnected) continue;
    if (isActiveStatus(effectiveStatus(session, now))) ++active;
  }

  const ledger = ledgerOf(ordered);
  const data: SessionsData = {
    mode: decision.mode,
    total,
    active: Math.min(active, 255),
    clients: Math.min(Math.max(0, clients), 255),
    focus: focusIndex < start || focusIndex >= start + window.length ? -1 : focusIndex - start,
    list: window.map((session) => entryOf(session, now)),
  };

  if (decision.manualId !== null) {
    const manualIndex = ordered.findIndex((session) => session.id === decision.manualId);
    if (manualIndex >= start && manualIndex < start + window.length) {
      data.manual = manualIndex - start;
    } else {
      data.manual = -1;
    }
  } else {
    data.manual = -1;
  }
  if (decision.override) data.ov = 1;
  if (ledger.known) {
    data.tt = ledger.total;
    data.tp = ledger.partial ? 1 : 0;
  }
  return data;
}
