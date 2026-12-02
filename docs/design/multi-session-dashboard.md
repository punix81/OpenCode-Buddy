# Multi-session dashboard — design (2026-11-29)

Status: **DESIGN ACCEPTED FOR IMPLEMENTATION** (Ubuntu development host). This document defines the
contract implemented by `feature/multi-session-dashboard`. It does not replace
`protocol/protocol-v1.md`; the additive wire extension is specified in §4 and must also be read there.

Classification used throughout: **VERIFIED** (observed in this session), **ASSUMPTION**,
**NOT VERIFIED** (no measurement yet).

## 1. Problem

Several OpenCode servers (IntelliJ IDEA integrated terminal, plain Ubuntu terminal, optional Desktop)
can run at once. Each one is a separate IPC **peer** with its own **sessions**. The Buddy can only
display one focus session, chosen by priority and recency with no way to pin it, and there is no
screen that lists what is running.

## 2. Vocabulary (non-negotiable)

| Term | Meaning | Cardinality |
| --- | --- | --- |
| OpenCode client | One OpenCode server process with its own storage | N |
| IPC peer | One plugin connection to the local bridge (one per OpenCode location) | N, ≤ 8 tracked |
| OpenCode session | One session id inside one client | N per client, ≤ 64 tracked |
| Sub-agent | A child task inside a session; it is **not** a session and never adds a row | 0..N per session |
| Main session | A session visible in the OpenCode session list | N |

Rules:

- A session belongs to exactly one peer while it is live. A second peer reporting the same id is
  dropped (existing ownership rule, Phase 3.1 §4). Therefore a session visible from two clients is
  counted **once**.
- A detached session (its peer disconnected, went stale or reported `source=degraded`) is kept as a
  **disconnected** row until its TTL, but it is excluded from focus, aggregate state and totals.
- Sub-agent usage is already folded into the parent session's counters by the plugin; the bridge never
  invents a row for it.

## 3. Focus model

### 3.1 AUTO (default)

Candidate order is the existing priority ladder (`permission_required` > `user_input_required` >
`error` > `retrying` > `compacting` > `working` > `thinking` > `generating` > `success` >
`interrupted` > `idle`), then the most recently updated session.

Anti-oscillation:

- When the best candidate and the current focus have the **same** priority, the focus is held for
  `focusHoldMs` (bridge configuration, default **5000 ms**, bounds 1000..60000). At equal priority a
  switch happens only after the hold expires.
- A **higher** priority candidate (a pending permission or question) takes the focus immediately.
- If the current focus becomes terminal or disconnected while another active session exists, the focus
  moves immediately: leaving a finished session is not oscillation.
- When the priority interaction is resolved, the ladder naturally returns to the previous working
  session; the hold prevents a flap back if a second prompt appears within the window.

Deterministic tie-break everywhere: `priority`, then `updatedAt` (descending), then the stable alias
index (ascending). No wall-clock randomness, no Map iteration order.

The clock is injected (`now` supplier) so tests are exact.

### 3.2 MANUAL

- The user selects a session on the device (triple tap). The bridge stores the selection **in memory
  only**; it is never written to the device NVS and never to a project path.
- Other sessions keep being tracked; their tokens and tools keep updating.
- Buddy, Session, Tokens, Tools and MCP Radar describe the **manual** session. System keeps its global
  metrics.
- If another session raises a permission or a user-input question, the focus **temporarily** moves to
  that session (highest priority, most recent). The manual selection is preserved and restored as soon
  as the interaction is resolved. The wire marks this with `ov: 1` and keeps `manual` pointing at the
  preserved session.
- If the manually selected session is closed, pruned or detached, the bridge falls back to AUTO
  deterministically and reports `mode: "auto"` on the next frame. No manual pin survives on a session
  that no longer exists.
- The bridge resets to AUTO on `very_long` (device preference reset) and on its own restart.

The ESP32 can never accept or refuse a permission: the protocol still has no such message and the
device keeps only one gesture-driven navigation surface.

## 4. Wire extension (NDJSON v1, additive)

### 4.1 Capability

The device advertises `sessions.list` in `hello.data.caps`. The bridge sends **no** `sessions` frame to
a device that does not advertise it. Phase 4.1 / RC1 firmware never receives a new frame, and a new
firmware connected to an old bridge keeps the six historical dashboards and never sends `triple`
(it can only learn that the bridge understands sessions by receiving a `sessions` frame).

### 4.2 `sessions` (B→D)

```json
{ "v": 1, "type": "sessions", "seq": 21, "data": {
  "mode": "manual",
  "total": 3,
  "active": 2,
  "clients": 2,
  "focus": 1,
  "manual": 1,
  "ov": 0,
  "tt": 65700,
  "tp": 0,
  "list": [
    { "a": "S01", "m": "DeepSeek", "s": "working", "k": 3, "ti": 12500, "to": 0, "d": 0 },
    { "a": "S02", "m": "LFM 2.5", "s": "generating", "k": 3, "ti": 45000, "to": 0, "d": 0 },
    { "a": "S03", "m": "Qwen", "s": "idle", "k": 3, "ti": 8200, "to": 0, "d": 0 }
  ] } }
```

| Field | Type | Meaning |
| --- | --- | --- |
| `mode` | `auto` / `manual` | Focus mode |
| `total` | 0..255 | Sessions tracked by the bridge |
| `active` | 0..255 | Sessions whose effective status is not terminal/idle/offline |
| `clients` | 0..255 | Connected IPC peers |
| `focus` | -1..count-1 | Index of the focus row in `list` |
| `manual` | -1..count-1 | Manual selection when it is inside the window, else -1 |
| `ov` | 0/1 | 1 when the focus is a temporary interaction override in MANUAL |
| `tt` | 0..2^53-1 | Cumulative input+output over **all tracked** sessions; omitted when no session has a known total |
| `tp` | 0/1 | 1 when `tt` is partial (some tracked session has unknown tokens) |
| `list[].a` | alias ≤ 8 | Stable alias `S01`..`S64`, assigned on first sight |
| `list[].m` | model ≤ 20 | Optional, sanitized display text |
| `list[].s` | status | Existing status enum (interaction priorities included) |
| `list[].k` | 0..3 | Bit 0 = input known, bit 1 = output known |
| `list[].ti`, `to` | uint32 | Per-session input/output; meaningless when the matching bit is 0 |
| `list[].d` | 0/1 | 1 = detached session (peer gone), shown OFFLINE |

`list` holds at most **4** rows (the window). The bridge keeps up to `MAX_SESSIONS` (64) and sends a
window centred on the focus, so no arbitrary 3-session limit exists anywhere. A `sessions` frame is
sent on the handshake, when the window content changes, and immediately after a triple tap; never on
every heartbeat. The frame is validated against the 2048-byte line bound before sending; if it would
exceed the bound the window is shortened (defensive, never expected with 4 rows).

### 4.3 `interaction` (D→B)

`data.gesture` gains `triple`; `data.screen` now allows 0..6. Both are only emitted by firmware that
has received a `sessions` frame, so Phase 4.1 firmware and old bridges never see an out-of-enum value.

## 5. Gesture FSM (one capacitive button)

Historical gestures are preserved exactly: short = next dashboard, double = Buddy, long (1.5 s) =
QUIET, very long (5 s) = preference reset. Triple is added without making a single tap wait for it:

- A short press still resolves after `doublePressWindowMs` (350 ms) as today.
- A **second** release within that window no longer emits `Double` immediately: it is held for
  `kTripleWindowMs` (240 ms). If a third press starts inside that window, the press is followed to its
  release: `Triple` when it is shorter than `longPressMs`, `Long` when it is not (long stays exclusive).
  If no third press arrives, `Double` is emitted after 240 ms. The extra latency applies to double
  only, never to a single tap.
- A long or very-long press discards any pending short, double or triple.
- The FSM stays non-blocking: it is polled from the main loop like today.

`Triple` is applied locally to the SESSIONS screen and a `triple` interaction frame is sent **only**
when the bridge has proven session support; otherwise the gesture is a no-op (no frame, no screen
change).

## 6. SESSIONS screen (design A — compact list)

240×240 GC9A01, 220×220 canvas, safe radius 106, dark theme, Codex Astra identity.

```text
              SESSIONS                title capsule, y=28
     3 SESSIONS        2 ACTIVE        y=48  (two measured columns)
  ┌──────────────────────────────────┐
  │ SESSION 01                12.5k  │  row 1, y=72   selected: Surface + accent bar
  │ DeepSeek · WORKING               │
  ├──────────────────────────────────┤
  │ SESSION 02                45.0k  │  row 2, y=106
  │ LFM 2.5 · GENERATING             │
  ├──────────────────────────────────┤
  │ SESSION 03                 8.2k  │  row 3, y=140
  │ Qwen · IDLE                      │
  └──────────────────────────────────┘
              TOTAL 65.7k              y=166 (≥65.7k when partial)
           MANUAL FOCUS S02            y=177
      MOCK 2 CLIENTS                  y=190  (source + clients; the six other screens keep y=194)
```

- Three rows, each 34 px tall; a fourth slot in the wire window is off-screen and exists only so the
  window can slide without a refetch.
- The selected row (focus) has a `Surface` background, an accent bar and white tokens; other rows use
  `Muted`. Green/blue/amber keep their existing state meanings through `accent()`/`stateLabel()`.
- The header is split into two measured columns (`3 SESSIONS`, `2 ACTIVE`): the single-line
  `3 SESSIONS / 2 ACTIVE` does not fit the 172-pixel chord at y=48 in FR or DE. The number of
  connected clients is appended to the footer (`MOCK 2 CLIENTS`) only when it is greater than one.
- Disconnected rows are dimmed and labelled `OFFLINE`.
- Tokens: per row input+output in 64-bit, `--` when unknown. `TOTAL` sums **all tracked** sessions and
  carries a `+` suffix when partial (`TOTAL 65.7k+`); it is never the context window occupancy. `+` is
  used because the bundled fonts are ASCII-only and cannot compose `≥`.
- Pagination: the window is focus-centred; the mode line shows `MANUAL FOCUS S02` and, when the list
  is a subset, `5-8/10` (stable alias range, not a window position). The separator is a space: the
  font cannot render `·`.
- EN, FR, DE through `Localization.cpp` `TextId`s only.

## 7. Buddy indicator

A single `Small` line at `y=44`, centred, in `Muted`/accent, between the title capsule (ends at 38) and
the visor (starts at 50): `2/3 ACTIVE` in AUTO, `MANUAL FOCUS S02` in MANUAL (a space, not `·`). It cannot mask the face, the
state line (157), the identity (178) or the footer (194). QUIET keeps it (it is a status, not motion).

## 8. Privacy

Nothing new leaves the process except: stable alias, sanitized model name (already allowed in `state`),
status, 32-bit token counters, mode and counts. No session id, project path, prompt, file content, tool
argument, request id or peer name is sent. The projection is rebuilt field by field in `PrivacyFilter`,
so a field added upstream cannot leak by accident.

## 9. Limits

| Limit | Value | Enforced in |
| --- | --- | --- |
| Sessions tracked per bridge | 64 — effective and hard (alias pool; eviction before insertion) | registry |
| Peers tracked | 8 | IPC server |
| Rows per `sessions` frame | 4 | projection |
| Line size | 2048 B including LF | codec + firmware parser |
| Pending interaction ids per session | 64 | registry |
| `focusHoldMs` | 1000..60000 | config validation |
| Alias | `S01`..`S64`, 3..8 bytes | registry + privacy |

## 10. Compatibility

- RC1 / Phase 4.1 firmware: never receives `sessions` (no cap), unchanged six screens, unchanged
  gestures.
- Old bridge + new firmware: no `sessions` frame, so no seventh screen data, `triple` is a no-op and
  the six screens behave exactly as before.
- Windows named pipes, Linux Unix sockets and multiple peers are unchanged: the feature is transport
  independent.
