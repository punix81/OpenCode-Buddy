import type { Bridge } from '../bridge.js';
import type { BridgeConfig } from '../config.js';
import type { IpcHello } from '../ipc/messages.js';
import { IPC_MAX_SERVERS, normalizeMcpStatus } from '../ipc/messages.js';
import { ipcPaths, type IpcPaths } from '../ipc/paths.js';
import { IpcServer } from '../ipc/server.js';
import type { Logger } from '../logger.js';
import { normalizeEvent } from '../normalize/normalizer.js';
import { ERROR_TTL_MS, INTERRUPTED_TTL_MS, SUCCESS_TTL_MS } from '../state/reducer.js';
import type { NormalizedEvent } from '../state/types.js';

// The plugin writes at least one heartbeat per beat interval; three missed beats
// mean that OpenCode location is gone even if the socket was never closed.
export const LIVE_STALE_MS = 15_000;
export const LIVE_WATCHDOG_MS = 5_000;
// The snapshot restores at most 20 sessions per peer; this cap documents the
// per-peer ownership invariant (AGENTS.md §11.4). It is enforced by the
// registry's shared MAX_SESSIONS bound (64 aliases), which protects the manual
// pin and pending interactions (F04). The source never evicts on its own.
export const MAX_SESSIONS_PER_PEER = 64;
// A plugin timestamp further in the future than this is clamped before ordering.
// Past timestamps stay untouched: a reconnect snapshot legitimately replays the
// start of a long-running execution (session.time.busy).
export const MAX_FUTURE_EVENT_SKEW_MS = 5 * 60 * 1000;

function defaultTerminalTtlMs(status: 'success' | 'error' | 'interrupted'): number {
  if (status === 'success') return SUCCESS_TTL_MS;
  if (status === 'error') return ERROR_TTL_MS;
  return INTERRUPTED_TTL_MS;
}

export interface LiveSourceOptions {
  bridge: Bridge;
  config: BridgeConfig;
  logger: Logger;
  paths?: IpcPaths;
  // Test seams only: production uses the exported constants. They let a test
  // prove the stale/degraded peer rules without a 15 s wait.
  staleMs?: number;
  watchdogMs?: number;
  terminalTtlMs?: (status: 'success' | 'error' | 'interrupted') => number;
}

export interface LiveStatus {
  connected: boolean;
  peers: number;
  appVersion: string | null;
  pluginVersion: string | null;
  lastEventAt: number | null;
}

interface PeerState {
  hello: IpcHello;
  lastSeen: number;
  health: 'ok' | 'degraded';
}

// Turns validated plugin messages into Buddy events. It owns everything that must
// survive between messages: MCP alias assignment, session ownership and per-peer
// liveness.
//
// One plugin instance exists per OpenCode location, so several peers are normal.
// A session belongs to exactly one peer: when that peer disappears (or its event
// source fails), only its own sessions are invalidated, never another project's.
//
// Session admission is owned by the registry alone: it applies the shared
// eviction order (detached, terminal, oldest inactive) and never evicts the
// manual selection or a row with a pending interaction (F04). The source only
// tracks ownership and stays in sync when the registry evicts a row
// (onSessionEvicted) or refuses insertion (onSessionSaturated); it never
// selects a victim itself.
export class LiveSource {
  private readonly paths: IpcPaths;
  private readonly server: IpcServer;
  private readonly aliases = new Map<string, string>();
  private readonly usedAliases = new Set<string>();
  private readonly peers = new Map<number, PeerState>();
  private readonly versions = new Map<number, string>();
  private readonly sessionsByPeer = new Map<number, Set<string>>();
  private readonly owners = new Map<string, number>();
  private readonly terminal = new Map<string, { status: 'success' | 'error' | 'interrupted'; at: number }>();
  private readonly pendingDetach = new Map<string, NodeJS.Timeout>();
  private readonly staleMs: number;
  private readonly watchdogMs: number;
  private readonly terminalTtlMs: (status: 'success' | 'error' | 'interrupted') => number;
  private watchdog: NodeJS.Timeout | null = null;
  private stopping = false;
  private opencode: 'connected' | 'offline' | 'unknown' = 'unknown';

  constructor(private readonly options: LiveSourceOptions) {
    this.staleMs = options.staleMs ?? LIVE_STALE_MS;
    this.watchdogMs = options.watchdogMs ?? LIVE_WATCHDOG_MS;
    this.terminalTtlMs = options.terminalTtlMs ?? defaultTerminalTtlMs;
    this.paths = options.paths ?? ipcPaths();
    // The registry owns admission: when it evicts a row, the source must stop
    // claiming ownership so a late event cannot resurrect a ghost.
    this.options.bridge.onSessionEvicted = (sessionId) => {
      this.dropOwnership(sessionId);
    };
    // When the registry refuses insertion (64 aliases in use and every
    // remaining row is indispensable), the new session was never admitted.
    // The source must forget it the same way, otherwise it would track a
    // ghost that never reaches the display.
    this.options.bridge.onSessionSaturated = (sessionId) => {
      this.dropOwnership(sessionId);
    };
    this.server = new IpcServer({
      paths: this.paths,
      logger: options.logger,
      onHello: (peer, hello) => this.onHello(peer, hello),
      onEvent: (peer, raw) => this.onEvent(peer, raw),
      onHeartbeat: (peer) => this.touch(peer),
      onSource: (peer, status) => this.onSource(peer, status),
      onDisconnect: (peer) => this.onDisconnect(peer),
    });
  }

  get status(): LiveStatus {
    const first = this.peers.values().next();
    const hello = first.done ? null : first.value.hello;
    const lastEventAt = first.done ? null : first.value.lastSeen;
    return {
      connected: this.peers.size > 0,
      peers: this.peers.size,
      appVersion: hello?.appVersion ?? null,
      pluginVersion: hello?.pluginVersion ?? null,
      lastEventAt,
    };
  }

  async start(): Promise<void> {
    this.stopping = false;
    await this.server.start();
    this.watchdog = setInterval(() => this.checkStale(), this.watchdogMs);
    this.watchdog.unref();
  }

  async stop(): Promise<void> {
    this.stopping = true;
    if (this.watchdog !== null) clearInterval(this.watchdog);
    this.watchdog = null;
    for (const sessionId of [...this.pendingDetach.keys()]) this.cancelPendingDetach(sessionId);
    for (const peer of [...this.peers.keys()]) this.dropPeer(peer, 'shutdown');
    this.setOpenCode('offline');
    await this.server.stop();
  }

  private touch(peer: number): void {
    const state = this.peers.get(peer);
    if (state !== undefined) state.lastSeen = Date.now();
  }

  // The System screen has one OpenCode row, while several located peers can be
  // connected. Report a version only when every observed peer agrees; otherwise
  // the row is unknown rather than the last hello winning by accident (V04).
  private syncVersion(): void {
    const distinct = new Set(this.versions.values());
    this.options.bridge.setOpenCodeVersion(
      distinct.size === 1 ? [...distinct][0] ?? null : null,
    );
  }

  private setOpenCode(value: 'connected' | 'offline' | 'unknown'): void {
    // Keep the per-peer versions for a recovery, but hide the value while no
    // healthy peer can vouch for it. A returning source restores it from the map.
    if (value === 'connected') this.syncVersion();
    else this.options.bridge.setOpenCodeVersion(null);
    if (value === this.opencode) return;
    this.opencode = value;
    if (value === 'connected') this.options.bridge.ingest({ kind: 'opencode.connected', at: Date.now() });
    else if (value === 'offline') this.options.bridge.ingest({ kind: 'opencode.offline', at: Date.now() });
    else this.options.bridge.ingest({ kind: 'opencode.unknown', at: Date.now() });
  }

  private healthyPeerExists(): boolean {
    for (const state of this.peers.values()) {
      if (state.health === 'ok') return true;
    }
    return false;
  }

  private onHello(peer: number, hello: IpcHello): void {
    this.peers.set(peer, { hello, lastSeen: Date.now(), health: 'ok' });
    this.options.logger.info(
      `opencode peer=${peer} app=${hello.app} version=${hello.appVersion} plugin=${hello.plugin} version=${hello.pluginVersion}`,
    );
    this.versions.set(peer, hello.appVersion);
    this.syncVersion();
    this.setOpenCode('connected');
    this.publishClients();
  }

  private onSource(peer: number, status: 'ok' | 'degraded'): void {
    const state = this.peers.get(peer);
    if (state === undefined) return;
    state.health = status;
    state.lastSeen = Date.now();
    this.options.logger.debug(`opencode peer=${peer} source=${status}`);
    if (status === 'degraded') {
      this.options.logger.warn(`opencode peer=${peer} event source degraded`);
      this.closePeerSessions(peer, 'degraded');
      if (!this.healthyPeerExists()) this.setOpenCode('offline');
    } else {
      this.setOpenCode('connected');
    }
  }

  private onDisconnect(peer: number): void {
    if (!this.peers.delete(peer)) return;
    this.versions.delete(peer);
    this.syncVersion();
    this.options.logger.info(`opencode peer=${peer} disconnected, peers=${this.peers.size}`);
    this.closePeerSessions(peer, 'disconnect');
    this.sessionsByPeer.delete(peer);
    if (!this.healthyPeerExists()) this.setOpenCode('offline');
    this.publishClients();
  }

  private checkStale(): void {
    const now = Date.now();
    for (const [peer, state] of this.peers) {
      if (now - state.lastSeen <= this.staleMs) continue;
      this.options.logger.warn(`opencode peer=${peer} silent, dropped`);
      this.dropPeer(peer, 'stale');
    }
    if (this.peers.size === 0) this.setOpenCode('offline');
  }

  private dropPeer(peer: number, reason: string): void {
    if (!this.peers.delete(peer)) return;
    this.versions.delete(peer);
    this.syncVersion();
    this.options.logger.info(`opencode peer=${peer} dropped reason=${reason}`);
    this.closePeerSessions(peer, reason);
    this.sessionsByPeer.delete(peer);
    this.publishClients();
  }

  // Terminal notifications stay on screen for their TTL even when OpenCode goes
  // away right after them; every other session of that peer is detached at once.
  // A terminal session is detached when its notification expires, never left
  // connected to a peer that no longer exists. Ownership is forgotten
  // immediately so a returning or different peer can re-own the id; a new event
  // cancels the pending detach.
  private closePeerSessions(peer: number, reason: string): void {
    // A peer's MCP view is only valid while that peer is alive; clear it before
    // the focus falls back to another peer.
    this.options.bridge.clearMcp?.(peer);
    const sessions = this.sessionsByPeer.get(peer);
    if (sessions === undefined) return;
    for (const sessionId of [...sessions]) {
      const info = this.terminal.get(sessionId);
      const remaining = info === undefined
        ? 0
        : info.at + this.terminalTtlMs(info.status) - Date.now();
      if (!this.stopping && info !== undefined && remaining > 0) {
        this.scheduleDetach(sessionId, remaining, reason);
        this.forget(sessionId);
      } else {
        this.options.logger.debug(`session detached reason=${reason}`);
        this.options.bridge.ingest({ kind: 'session.detached', sessionId, at: Date.now() });
        this.forget(sessionId);
      }
    }
    sessions.clear();
  }

  private scheduleDetach(sessionId: string, delayMs: number, reason: string): void {
    this.cancelPendingDetach(sessionId);
    const timer = setTimeout(() => {
      this.pendingDetach.delete(sessionId);
      if (this.stopping) return;
      this.options.logger.debug(`session detached reason=${reason} after terminal ttl`);
      this.options.bridge.ingest({ kind: 'session.detached', sessionId, at: Date.now() });
      this.terminal.delete(sessionId);
    }, Math.max(1, delayMs));
    timer.unref?.();
    this.pendingDetach.set(sessionId, timer);
  }

  private cancelPendingDetach(sessionId: string): void {
    const timer = this.pendingDetach.get(sessionId);
    if (timer === undefined) return;
    clearTimeout(timer);
    this.pendingDetach.delete(sessionId);
  }

  private publishClients(): void {
    this.options.bridge.setClients(this.peers.size);
  }

  private forget(sessionId: string): void {
    this.owners.delete(sessionId);
    this.terminal.delete(sessionId);
  }

  // Drop every trace of ownership the source holds for a session: the owner,
  // the terminal bookkeeping, the pending detach and the per-peer set. Called
  // when the registry evicts a row or refuses insertion, so the source never
  // tracks a ghost.
  private dropOwnership(sessionId: string): void {
    this.cancelPendingDetach(sessionId);
    const peer = this.owners.get(sessionId);
    this.forget(sessionId);
    if (peer !== undefined) this.sessionsByPeer.get(peer)?.delete(sessionId);
  }

  // Returns true when this peer becomes the owner of a session the bridge did
  // not know yet, so the caller can report its provenance after the event that
  // created the session has been ingested.
  //
  // This never selects a victim: admission is decided by the registry when
  // the event is ingested, using the shared eviction order that protects the
  // manual selection and pending interactions. The registry calls back through
  // onSessionEvicted / onSessionSaturated so this map stays in sync.
  private own(peer: number, sessionId: string): boolean {
    this.cancelPendingDetach(sessionId);
    let sessions = this.sessionsByPeer.get(peer);
    if (sessions === undefined) {
      sessions = new Set<string>();
      this.sessionsByPeer.set(peer, sessions);
    }
    if (sessions.has(sessionId)) {
      return false;
    }
    sessions.add(sessionId);
    this.owners.set(sessionId, peer);
    return true;
  }

  private aliasFor(name: string): string {
    const existing = this.aliases.get(name);
    if (existing !== undefined) return existing;
    if (this.aliases.size >= IPC_MAX_SERVERS) return 'MCP';
    const configured = this.options.config.mcpAliases[name];
    if (configured !== undefined && !this.usedAliases.has(configured)) {
      this.aliases.set(name, configured);
      this.usedAliases.add(configured);
      return configured;
    }
    let index = 1;
    while (this.usedAliases.has(`MCP-${index}`)) ++index;
    const alias = `MCP-${index}`;
    this.aliases.set(name, alias);
    this.usedAliases.add(alias);
    return alias;
  }

  // A future plugin timestamp would freeze a session (TTL never reached) and
  // block later events (ordering reference). Past values are legitimate: a
  // reconnect snapshot replays the start of the current execution. Clamp only
  // the future, at the trust boundary; normalizeEvent stays deterministic.
  private clampTimestamp(raw: Record<string, unknown>): Record<string, unknown> {
    const now = Date.now();
    const at = raw['at'];
    if (typeof at !== 'number' || !Number.isFinite(at)) return raw;
    if (at <= now + MAX_FUTURE_EVENT_SKEW_MS) return raw;
    this.options.logger.warn('future event timestamp clamped');
    return { ...raw, at: now };
  }

  private onEvent(peer: number, raw: Record<string, unknown>): void {
    const peerState = this.peers.get(peer);
    if (peerState === undefined) {
      this.options.logger.warn('event from an unknown or disconnected peer, dropped');
      return;
    }
    if (peerState.health !== 'ok') {
      this.options.logger.warn('event from a degraded peer, dropped');
      return;
    }
    this.touch(peer);
    const clamped = this.clampTimestamp(raw);
    this.options.logger.debug(`event kind=${String(clamped['kind'])}`);

    const event: NormalizedEvent | null =
      clamped['kind'] === 'mcp.status'
        ? (normalizeMcpStatus(clamped, {
            allowRealMcpNames: this.options.config.allowRealMcpNames,
            aliasFor: (name) => this.aliasFor(name),
          }) as NormalizedEvent | null)
        : normalizeEvent(clamped);

    if (event === null) {
      this.options.logger.warn(`live event dropped kind=${String(clamped['kind'])}`);
      return;
    }

    if (event.kind !== 'mcp.status' && 'sessionId' in event) {
      const sessionId = event.sessionId;
      const owner = this.owners.get(sessionId);
      if (event.kind === 'session.closed') {
        // Only the owner may close its session. A close from another peer (or a
        // duplicate close after the owner forgot it) must not delete a row.
        if (owner !== peer) {
          this.options.logger.warn('session close from a non-owner, dropped');
          return;
        }
        this.cancelPendingDetach(sessionId);
        this.forget(sessionId);
        this.sessionsByPeer.get(peer)?.delete(sessionId);
        this.options.bridge.ingest(event);
        return;
      }
      if (owner !== undefined && owner !== peer) {
        this.options.logger.warn('session owned by another peer, dropped');
        return;
      }
      this.cancelPendingDetach(sessionId);
      const newlyOwned = this.own(peer, sessionId);
      if (event.kind === 'execution.succeeded') {
        this.terminal.set(sessionId, { status: 'success', at: event.at });
      } else if (event.kind === 'execution.failed') {
        this.terminal.set(sessionId, { status: 'error', at: event.at });
      } else if (event.kind === 'execution.interrupted') {
        this.terminal.set(sessionId, { status: 'interrupted', at: event.at });
      } else if (event.kind === 'execution.started' || event.kind === 'phase') {
        this.terminal.delete(sessionId);
      }
      this.options.bridge.ingest(event);
      // The registry may have refused insertion (saturated) during ingest; in
      // that case onSessionSaturated drops ownership synchronously and the
      // provenance event must not be emitted for a session that was never
      // admitted.
      if (newlyOwned && this.owners.get(sessionId) === peer) {
        // Provenance for the registry only: client type and peer id never reach
        // the device. Sent after the event so the session exists in the
        // registry, otherwise a first session would stay unattributed.
        this.options.bridge.ingest({
          kind: 'session.peer',
          sessionId,
          at: Date.now(),
          client: this.peers.get(peer)?.hello.app ?? null,
          peer,
        });
      }
      return;
    }

    if (event.kind === 'mcp.status') {
      this.options.bridge.ingest({ ...event, peer });
      return;
    }

    this.options.bridge.ingest(event);
  }
}
