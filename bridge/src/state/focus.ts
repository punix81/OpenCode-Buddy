import { effectiveStatus, isActiveStatus, isTerminalStatus, statusPriority } from './reducer.js';
import type { SessionState } from './types.js';

export const DEFAULT_FOCUS_HOLD_MS = 5000;
export const FOCUS_HOLD_MIN_MS = 1000;
export const FOCUS_HOLD_MAX_MS = 60000;

export type FocusMode = 'auto' | 'manual';

export interface FocusDecision {
  mode: FocusMode;
  // Session the display follows. Null only when no live session exists.
  focusId: string | null;
  // Manual selection, preserved across a temporary interaction override.
  manualId: string | null;
  // True when the focus is an override of the manual selection.
  override: boolean;
}

interface Ranked {
  session: SessionState;
  status: ReturnType<typeof effectiveStatus>;
  priority: number;
}

function ranked(session: SessionState, now: number): Ranked {
  const status = effectiveStatus(session, now);
  return { session, status, priority: statusPriority(status) };
}

// Deterministic order: priority, then most recently updated, then stable alias.
// Map iteration order never decides anything.
function better(left: Ranked, right: Ranked): boolean {
  if (left.priority !== right.priority) return left.priority < right.priority;
  if (left.session.updatedAt !== right.session.updatedAt) {
    return left.session.updatedAt > right.session.updatedAt;
  }
  return left.session.aliasIndex < right.session.aliasIndex;
}

function bestOf(sessions: readonly SessionState[], now: number): Ranked | null {
  let best: Ranked | null = null;
  for (const session of sessions) {
    if (session.disconnected) continue;
    const candidate = ranked(session, now);
    if (best === null || better(candidate, best)) best = candidate;
  }
  return best;
}

// Two states of the focus machine:
//
// AUTO   the best live session wins, but an equal-priority change is held for
//        `holdMs` so two agents finishing and starting do not make the screen
//        flap. A higher priority (permission, question) and leaving a finished
//        session bypass the hold.
// MANUAL the user's session wins until it disappears; a pending interaction in
//        another session temporarily overrides it and is released afterwards.
//
// The clock is a parameter, never read from Date here: tests are exact.
export class FocusPolicy {
  private modeValue: FocusMode = 'auto';
  private manualIdValue: string | null = null;
  private focusIdValue: string | null = null;
  private lastSwitchAt = 0;
  private overrideValue = false;

  constructor(private readonly holdMs: number = DEFAULT_FOCUS_HOLD_MS) {}

  get mode(): FocusMode {
    return this.modeValue;
  }

  get manualId(): string | null {
    return this.manualIdValue;
  }

  // The device asked for the next session (triple tap).
  //
  // AUTO:   select the session after the current focus and enter MANUAL. A
  //         single live session has no next value, so the gesture is a no-op.
  // MANUAL: advance; after the last session the cycle returns to AUTO, which is
  //         the documented way back to automatic focus.
  nextSession(sessions: readonly SessionState[], now: number): FocusDecision {
    const live = sessions
      .filter((session) => !session.disconnected)
      .sort((left, right) => left.aliasIndex - right.aliasIndex);
    if (live.length === 0) {
      return this.decide(sessions, now);
    }

    if (this.modeValue === 'auto') {
      if (live.length < 2) {
        return this.decide(sessions, now);
      }
      const current = live.findIndex((session) => session.id === this.focusIdValue);
      const next = live[(current + 1) % live.length] ?? live[0]!;
      this.modeValue = 'manual';
      this.manualIdValue = next.id;
      this.focusIdValue = next.id;
      this.overrideValue = false;
      this.lastSwitchAt = now;
      return this.decide(sessions, now);
    }

    const current = live.findIndex((session) => session.id === this.manualIdValue);
    if (current < 0) {
      // The pinned session vanished while the gesture was in flight.
      return this.reset(now, sessions);
    }
    if (current >= live.length - 1) {
      return this.reset(now, sessions);
    }
    const next = live[current + 1]!;
    this.manualIdValue = next.id;
    this.focusIdValue = next.id;
    this.overrideValue = false;
    this.lastSwitchAt = now;
    return this.decide(sessions, now);
  }

  // Device preference reset (very long press) and bridge restart.
  reset(now: number, sessions: readonly SessionState[] = []): FocusDecision {
    this.modeValue = 'auto';
    this.manualIdValue = null;
    this.focusIdValue = null;
    this.overrideValue = false;
    this.lastSwitchAt = now;
    return this.decide(sessions, now);
  }

  decide(sessions: readonly SessionState[], now: number): FocusDecision {
    if (this.modeValue === 'manual') {
      const live = sessions.filter((session) => !session.disconnected);
      const manual = live.find((session) => session.id === this.manualIdValue);
      if (manual === undefined) {
        // Never pin a session that no longer exists: fall back to AUTO.
        this.modeValue = 'auto';
        this.manualIdValue = null;
        this.overrideValue = false;
        return this.decideAuto(sessions, now);
      }
      // The manual session takes part in the comparison: a permission or a
      // question on the pinned session is as real as one on another session.
      // Only a strictly higher interaction priority overrides the pin; an equal
      // priority leaves the user's selection in place. This keeps the rule
      // deterministic when several prompts are pending at once.
      const pending = live.filter(
        (session) => session.pendingPermissions > 0 || session.pendingQuestions > 0,
      );
      const interaction = bestOf(pending, now);
      const manualPending = manual.pendingPermissions > 0 || manual.pendingQuestions > 0;
      const manualRank = manualPending ? statusPriority(effectiveStatus(manual, now)) : Number.POSITIVE_INFINITY;
      const override = interaction !== null && interaction.priority < manualRank;
      const focusId = override && interaction !== null ? interaction.session.id : manual.id;
      this.overrideValue = override;
      if (focusId !== this.focusIdValue) {
        this.focusIdValue = focusId;
        this.lastSwitchAt = now;
      }
      return {
        mode: 'manual',
        focusId,
        manualId: manual.id,
        override: this.overrideValue,
      };
    }
    return this.decideAuto(sessions, now);
  }

  private decideAuto(sessions: readonly SessionState[], now: number): FocusDecision {
    const best = bestOf(sessions, now);
    if (best === null) {
      this.focusIdValue = null;
      this.overrideValue = false;
      this.manualIdValue = null;
      return { mode: 'auto', focusId: null, manualId: null, override: false };
    }

    const current = sessions.find(
      (session) => session.id === this.focusIdValue && !session.disconnected,
    );
    let focus: Ranked;
    if (current === undefined) {
      // First decision, or the focus disappeared: adopt the best immediately.
      focus = best;
    } else {
      const currentRank = ranked(current, now);
      const active = sessions.filter(
        (session) => !session.disconnected && isActiveStatus(effectiveStatus(session, now)),
      );
      const bestActive = bestOf(active, now);
      if (isTerminalStatus(currentRank.status) && bestActive !== null &&
          bestActive.session.id !== current.id) {
        // Leaving a finished session is not oscillation: move at once.
        focus = bestActive;
      } else if (best.priority < currentRank.priority) {
        focus = best;
      } else if (best.priority === currentRank.priority && best.session.id !== current.id &&
                 now - this.lastSwitchAt >= this.holdMs) {
        focus = best;
      } else {
        focus = currentRank;
      }
    }

    if (focus.session.id !== this.focusIdValue) {
      this.focusIdValue = focus.session.id;
      this.lastSwitchAt = now;
    }
    this.overrideValue = false;
    return {
      mode: 'auto',
      focusId: focus.session.id,
      manualId: this.manualIdValue,
      override: false,
    };
  }
}
