import type { McpStatusData, OpenCodeLink, Source, StateData } from '../protocol/types.js';
import { MetricsManager, type MetricsSnapshot } from '../metrics/metrics.js';
import { DEFAULT_FOCUS_HOLD_MS, FocusPolicy, type FocusDecision } from './focus.js';
import { buildSessions } from './sessions.js';
import { newSession, type McpServerState, type NormalizedEvent, type SessionState } from './types.js';
import { isTerminalStatus, reduceState, type ReduceContext } from './reducer.js';

interface McpSnapshot {
  online: number;
  total: number;
  servers: McpServerState[];
}

// A session nobody has touched for this long is not worth remembering; it would
// only grow the registry for the lifetime of the bridge.
export const SESSION_TTL_MS = 30 * 60 * 1000;
// A detached session is a diagnostic trace, not a history: it disappears five
// minutes after its peer went away even if its last activity is recent.
export const DETACHED_TTL_MS = 5 * 60 * 1000;
export const MAX_SESSIONS = 64;
// The wire alias is S01..S64 and is the effective hard limit. An insertion at
// the cap releases one alias first (detached, then terminal, then oldest
// inactive); only when every session is indispensable is the event dropped.
export const MAX_ALIASES = MAX_SESSIONS;
const MAX_INTERACTION_IDS = 64;

export interface RegistryOptions {
  // Ownership sync: the source forgets a session the registry had to evict.
  onEvict?: (sessionId: string) => void;
  // Every row is protected/manual: the new session cannot be displayed.
  onSaturated?: (sessionId: string) => void;
}

export class SessionRegistry {
  private readonly sessions = new Map<string, SessionState>();
  private readonly metrics = new MetricsManager();
  private readonly focus: FocusPolicy;
  private readonly options: RegistryOptions;
  // One MCP view per IPC peer; 0 is the peerless/mock view. A snapshot is valid
  // while the peer is alive: the plugin publishes on connect and on change, so
  // a wall-clock TTL would blank valid data. Peer loss clears the entry.
  private readonly mcpByPeer = new Map<number, McpSnapshot & { at: number }>();
  private opencode: OpenCodeLink = 'unknown';
  private clients = 0;
  private nextAlias = 1;
  private saturationCount = 0;

  constructor(holdMs: number = DEFAULT_FOCUS_HOLD_MS, options: RegistryOptions = {}) {
    this.focus = new FocusPolicy(holdMs);
    this.options = options;
  }

  get saturated(): number {
    return this.saturationCount;
  }

  private aliasFor(): { alias: string; index: number } | null {
    for (let attempt = 0; attempt < MAX_ALIASES; ++attempt) {
      const index = this.nextAlias;
      this.nextAlias = index >= MAX_ALIASES ? 1 : index + 1;
      const alias = `S${String(index).padStart(2, '0')}`;
      let used = false;
      for (const session of this.sessions.values()) {
        if (session.aliasIndex === index) {
          used = true;
          break;
        }
      }
      if (!used) return { alias, index };
    }
    return null;
  }

  private ensure(sessionId: string, at: number): SessionState | null {
    let session = this.sessions.get(sessionId);
    if (session === undefined) {
      let slot = this.aliasFor();
      if (slot === null) {
        // Every alias is taken. Release one row before dropping the event, in
        // the documented order: detached, terminal, oldest inactive. The manual
        // selection and any pending interaction are never candidates.
        const victim = this.evictionCandidate();
        if (victim === null) {
          ++this.saturationCount;
          this.options.onSaturated?.(sessionId);
          return null;
        }
        this.evict(victim);
        slot = this.aliasFor();
        if (slot === null) {
          ++this.saturationCount;
          this.options.onSaturated?.(sessionId);
          return null;
        }
      }
      session = newSession(sessionId, at, slot.alias, slot.index);
      this.sessions.set(sessionId, session);
    }
    session.updatedAt = at;
    // Any live event re-attaches a session whose peer came back.
    session.disconnected = false;
    session.detachedAt = null;
    return session;
  }

  private evictionCandidate(): SessionState | null {
    const manual = this.focus.manualId === null ? undefined : this.sessions.get(this.focus.manualId);
    const protectedManual = manual !== undefined && !manual.disconnected ? manual.id : null;
    const candidates = [...this.sessions.values()].filter(
      (session) =>
        session.id !== protectedManual &&
        session.pendingPermissions === 0 &&
        session.pendingQuestions === 0,
    );
    const byAge = (left: SessionState, right: SessionState): number =>
      left.updatedAt - right.updatedAt || left.aliasIndex - right.aliasIndex;

    const detached = candidates.filter((session) => session.disconnected).sort(byAge);
    if (detached.length > 0) return detached[0]!;

    const terminal = candidates
      .filter((session) => isTerminalStatus(session.status) || session.terminalAt !== null)
      .sort(byAge);
    if (terminal.length > 0) return terminal[0]!;

    const inactive = candidates
      .filter((session) => session.status === 'idle' || session.status === 'offline')
      .sort(byAge);
    return inactive[0] ?? null;
  }

  private evict(session: SessionState): void {
    this.sessions.delete(session.id);
    this.metrics.removeSession(session.id);
    this.options.onEvict?.(session.id);
  }

  setClients(count: number): void {
    this.clients = Math.max(0, Math.min(255, Math.trunc(count)));
  }

  apply(event: NormalizedEvent): void {
    switch (event.kind) {
      case 'opencode.connected':
        this.opencode = 'connected';
        return;
      case 'opencode.offline':
        this.opencode = 'offline';
        // Old MCP values must never look current once OpenCode is gone.
        this.mcpByPeer.clear();
        return;
      case 'opencode.unknown':
        this.opencode = 'unknown';
        this.mcpByPeer.clear();
        return;
      case 'mcp.status':
        this.mcpByPeer.set(event.peer ?? 0, {
          online: event.online,
          total: event.total,
          servers: event.servers,
          at: event.at,
        });
        return;
      case 'session.detached': {
        const session = this.sessions.get(event.sessionId);
        if (session === undefined) return;
        // The peer is gone: no pending prompt can be answered any more, so the
        // row must not keep an interaction priority that nobody can resolve.
        session.disconnected = true;
        session.detachedAt = event.at;
        session.status = 'offline';
        session.pendingPermissions = 0;
        session.pendingQuestions = 0;
        session.permissionIds.clear();
        session.questionIds.clear();
        return;
      }
      case 'session.peer': {
        const session = this.sessions.get(event.sessionId);
        if (session === undefined) return;
        session.client = event.client;
        session.peer = event.peer;
        return;
      }
      default:
        break;
    }

    if (event.kind === 'session.closed') {
      this.sessions.delete(event.sessionId);
      this.metrics.removeSession(event.sessionId);
      return;
    }

    const prior = this.sessions.get(event.sessionId);
    // Events carry the source timestamp. A late or reordered transition older
    // than the last known one (or older than a terminal state) must not revive
    // or rewrite the session. execution.started is exempt: a reconnect snapshot
    // restores it from Session.Info.time.busy, which predates the snapshot.
    if (prior !== undefined && event.kind !== 'execution.started') {
      const reference = prior.terminalAt ?? prior.updatedAt;
      if (event.at < reference) return;
    }

    const session = this.ensure(event.sessionId, event.at);
    if (session === null) return;

    switch (event.kind) {
      case 'session.started':
        session.status = 'idle';
        session.terminalAt = null;
        return;
      case 'session.idle':
        session.status = 'idle';
        session.terminalAt = null;
        session.retryAttempt = 0;
        return;
      case 'execution.started':
        session.status = 'thinking';
        session.startedAt = event.at;
        session.terminalAt = null;
        session.retryAttempt = 0;
        return;
      case 'execution.succeeded':
        session.status = 'success';
        session.terminalAt = event.at;
        return;
      case 'execution.failed':
        session.status = 'error';
        session.terminalAt = event.at;
        return;
      case 'execution.interrupted':
        session.status = 'interrupted';
        session.terminalAt = event.at;
        return;
      case 'phase':
        // A phase can be the first trace of an execution seen by this bridge
        // (attach mid-run, missed execution.started). Start the chronometer from
        // that first trace instead of leaving it at zero; a phase that arrives
        // while the session is already running keeps the original start.
        if (session.startedAt === null || !isRunning(session.status)) {
          session.startedAt = event.at;
        }
        session.status = event.status;
        session.terminalAt = null;
        return;
      case 'permission.asked': {
        const id = event.requestId;
        if (id !== undefined) {
          if (session.permissionIds.has(id)) return;
          if (session.permissionIds.size >= MAX_INTERACTION_IDS) return;
          session.permissionIds.add(id);
        }
        session.pendingPermissions = Math.min(255, session.pendingPermissions + 1);
        return;
      }
      case 'permission.replied': {
        const id = event.requestId;
        if (id !== undefined) {
          if (!session.permissionIds.delete(id)) return;
        }
        session.pendingPermissions = Math.max(0, session.pendingPermissions - 1);
        return;
      }
      case 'permission.sync': {
        session.permissionIds = new Set(event.requestIds.slice(0, MAX_INTERACTION_IDS));
        session.pendingPermissions = Math.min(255, session.permissionIds.size);
        return;
      }
      case 'question.asked': {
        const id = event.requestId;
        if (id !== undefined) {
          if (session.questionIds.has(id)) return;
          if (session.questionIds.size >= MAX_INTERACTION_IDS) return;
          session.questionIds.add(id);
        }
        session.pendingQuestions = Math.min(255, session.pendingQuestions + 1);
        return;
      }
      case 'question.replied': {
        const id = event.requestId;
        if (id !== undefined) {
          if (!session.questionIds.delete(id)) return;
        }
        session.pendingQuestions = Math.max(0, session.pendingQuestions - 1);
        return;
      }
      case 'retry.scheduled':
        session.status = 'retrying';
        session.retryAttempt = event.attempt;
        session.terminalAt = null;
        return;
      case 'compaction.started':
        session.status = 'compacting';
        session.terminalAt = null;
        return;
      case 'compaction.ended':
        session.status = session.tools.running > 0 ? 'working' : 'idle';
        return;
      case 'tool.started': {
        const changed = this.metrics.recordTool(
          event.sessionId,
          event.messageId,
          event.toolId,
          'started',
          event.category,
        );
        if (changed) {
          session.tools = this.metrics.toolsFor(event.sessionId);
          session.status = 'working';
          session.terminalAt = null;
        }
        return;
      }
      case 'tool.succeeded':
      case 'tool.failed': {
        const outcome = event.kind === 'tool.succeeded' ? 'succeeded' : 'failed';
        // A late outcome without a start must update the counters but never
        // revive an idle/terminal session.
        const hadRunning = session.tools.running > 0;
        const changed = this.metrics.recordTool(
          event.sessionId,
          event.messageId,
          event.toolId,
          outcome,
          event.category,
        );
        if (changed) {
          session.tools = this.metrics.toolsFor(event.sessionId);
          if (hadRunning) {
            session.status = session.tools.running > 0 ? 'working' : 'thinking';
            session.terminalAt = null;
          }
        }
        return;
      }
      case 'usage': {
        this.metrics.recordUsage(event.sessionId, {
          ...(event.input !== undefined ? { input: event.input } : {}),
          ...(event.output !== undefined ? { output: event.output } : {}),
          ...(event.reasoning !== undefined ? { reasoning: event.reasoning } : {}),
          ...(event.cacheRead !== undefined ? { cacheRead: event.cacheRead } : {}),
          ...(event.cacheWrite !== undefined ? { cacheWrite: event.cacheWrite } : {}),
        });
        session.tokens = this.metrics.tokensFor(event.sessionId);
        return;
      }
      case 'model':
        session.model = event.model;
        session.agent = event.agent;
        return;
      default:
        return;
    }
  }

  private prune(now: number): void {
    for (const [id, session] of this.sessions) {
      if (session.disconnected) {
        // A detached row is a transient diagnostic, not history.
        if (session.detachedAt !== null && now - session.detachedAt > DETACHED_TTL_MS) {
          this.sessions.delete(id);
          this.metrics.removeSession(id);
          this.options.onEvict?.(id);
        }
        continue;
      }
      if (session.pendingPermissions > 0 || session.pendingQuestions > 0) continue;
      if (now - session.updatedAt <= SESSION_TTL_MS) continue;
      this.sessions.delete(id);
      this.metrics.removeSession(id);
      this.options.onEvict?.(id);
    }
    // The alias pool enforces the 64-session limit at insertion. There is no
    // separate overflow eviction path: a row is only removed here by TTL.
  }

  list(): SessionState[] {
    return [...this.sessions.values()];
  }

  // The device asked for the next session (triple tap) or a preference reset.
  nextFocus(now: number): FocusDecision {
    return this.focus.nextSession(this.list(), now);
  }

  resetFocus(now: number): FocusDecision {
    return this.focus.reset(now, this.list());
  }

  get focusMode(): 'auto' | 'manual' {
    return this.focus.mode;
  }

  // The focus owner's MCP view wins. No owner (no session) is unambiguous only
  // when a single peer is connected; with several peers the screen stays unknown
  // rather than mixing two lists. A known owner without a snapshot is unknown,
  // never another peer's data.
  private mcpFor(
    decision: FocusDecision,
    sessions: readonly SessionState[],
    source: Source,
  ): McpStatusData | null {
    const focus = decision.focusId === null
      ? null
      : sessions.find((session) => session.id === decision.focusId) ?? null;
    const peer = focus?.peer ?? null;
    let snapshot: McpSnapshot | undefined;
    if (peer !== null) {
      snapshot = this.mcpByPeer.get(peer);
    } else if (focus === null) {
      snapshot = this.mcpByPeer.get(0);
      if (snapshot === undefined && this.mcpByPeer.size === 1) {
        snapshot = [...this.mcpByPeer.values()][0];
      }
    } else {
      snapshot = this.mcpByPeer.get(0);
    }
    if (snapshot === undefined) return null;
    return { online: snapshot.online, total: snapshot.total, servers: snapshot.servers, source };
  }

  clearMcp(peer: number): void {
    this.mcpByPeer.delete(peer);
  }

  snapshotWithMcp(context: ReduceContext): { state: StateData; mcp: McpStatusData | null } {
    this.prune(context.now);
    const sessions = this.list();
    const decision = this.focus.decide(sessions, context.now);
    const mcp = this.mcpFor(decision, sessions, context.source);
    return {
      state: reduceState(sessions, mcp, this.opencode, context, decision),
      mcp,
    };
  }

  snapshot(context: ReduceContext): StateData {
    return this.snapshotWithMcp(context).state;
  }

  mcpStatus(context: ReduceContext): McpStatusData | null {
    return this.snapshotWithMcp(context).mcp;
  }

  // The bounded session window for the SESSIONS dashboard. It shares the focus
  // decision with the state snapshot, so both describe the same selection.
  sessionWindow(context: ReduceContext): ReturnType<typeof buildSessions> {
    this.prune(context.now);
    const sessions = this.list();
    const decision = this.focus.decide(sessions, context.now);
    return buildSessions(sessions, decision, this.clients, context.now);
  }

  metricsSnapshot(): MetricsSnapshot {
    return this.metrics.snapshot();
  }
}

function isRunning(status: SessionState['status']): boolean {
  return status !== 'idle' && status !== 'success' && status !== 'error' &&
    status !== 'interrupted' && status !== 'offline';
}
