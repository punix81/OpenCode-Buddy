# Multi-session implementation

Status: **IMPLEMENTED — software gates green; firmware experimental, flashed application-only and
functionally validated under VMware on 2026-11-29; final hardware acceptance pending** (Ubuntu
development host). Design contract: [design/multi-session-dashboard.md](design/multi-session-dashboard.md).
Wire specification: [../protocol/protocol-v1.md](../protocol/protocol-v1.md) (`sessions`, `triple`).

## 1. What changed

| Layer | Change |
| --- | --- |
| Plugin | No behavioural change: the IPC hello already carries the client app name, which the bridge stores as the session's client type. |
| Bridge | Stable session aliases, detached sessions, focus policy (AUTO/MANUAL), bounded `sessions` window, `triple`/`very_long` handling, `focusHoldMs`. |
| Protocol | Additive `sessions` message behind the `sessions.list` capability; `interaction.gesture="triple"` and `screen=6`. |
| Firmware | Seventh SESSIONS dashboard, Buddy session indicator, `SessionBoard` model, strict `sessions` parser, triple-tap FSM. |
| Simulator / previews | `sessions` reception, `triple` emission, multi-session image sheets. |
| Tests | 32 new bridge tests, 1 new touch suite, 19 new protocol assertions, 4 new preview tests, new vectors. |

## 2. Data flow

```text
OpenCode server (CLI / IDE terminal / Desktop)
        │  events, hello(app, version), heartbeat
        ▼
plugin 0.1.0 ── IPC (Unix socket or Windows pipe, 0600 token) ──▶ LiveSource
                                                                  │ normalized events
                                                                  ▼
                                                        SessionRegistry (≤64 sessions)
                                                          │ focus policy
                                                          ▼
                                                  PrivacyFilter.projectSessions
                                                          │ ≤4 rows, ≤2048 B
                                                          ▼
                                                 USB CDC ── NDJSON ──▶ firmware
                                                                       SessionBoard
                                                                       ├ SESSIONS screen
                                                                       └ Buddy indicator
```

## 3. Registry

- `SessionState` gained `alias`, `aliasIndex`, `client`, `peer`, `disconnected`, `detachedAt`. The session
  id remains bridge-only.
- Aliases are `S01`..`S64`, assigned on first sight from a monotonic counter with a free-slot scan. They
  are unique and stable for the lifetime of the session. At the 64-alias cap one row is released
  before the new session is inserted: detached first, then terminal, then the oldest inactive. The
  manual selection and any pending permission/question are never candidates. If every row is
  indispensable the event is dropped, `registry.saturated` increments and the bridge logs an explicit
  saturation warning (no alias above `S64` and no ghost row). Evictions remove the metrics entry and
  notify the source, which forgets the ownership.
- A live session is owned by exactly one IPC peer (existing Phase 3.1 rule). A second peer reporting the
  same id is dropped, so a session seen from two clients is counted once.
- When a peer disconnects, goes stale or reports `source=degraded`, its non-terminal sessions emit
  `session.detached`: the row keeps its alias, model and counters, is shown OFFLINE, is excluded from
  focus, aggregate status and active counts, and is pruned `DETACHED_TTL_MS` (5 min) after detachment.
  Terminal notifications keep their existing TTL, so a finished run stays visible as before.
- `client` is the peer's `app` string ("cli", "desktop", …). It is stored for diagnostics only; the wire
  never carries it. IntelliJ's integrated terminal is indistinguishable from a plain terminal and is
  therefore reported as `cli`, never guessed.

## 4. Focus policy (`bridge/src/state/focus.ts`)

The manual session takes part in the interaction comparison. A permission or a question on the pinned
session is a real interaction; only a **strictly higher** priority on another session overrides the
pin. Two permissions at the same priority leave the manual selection in place (deterministic), and
resolving the override restores it without another gesture.

AUTO:

1. Rank live sessions by effective status priority, then `updatedAt` descending, then alias index.
2. A higher-priority candidate (permission, question, error, …) takes the focus immediately.
3. An equal-priority change is held for `focusHoldMs` (default 5000, configurable 1000..60000).
4. A terminal focus yields immediately to an active session.
5. A detached session never takes focus.

MANUAL:

- The pinned session wins; other sessions keep updating in the background.
- A pending permission/question in another session overrides the focus (`ov=1`) and the manual id is
  preserved (`manual`). Resolving it restores the pin without another gesture.
- If the pinned session is closed, pruned or detached, the policy falls back to AUTO deterministically
  and reports `mode: "auto"` on the next frame.
- `very_long` (device preference reset) resets the policy. A bridge restart starts in AUTO: no session
  id is persisted, in the bridge or in the device NVS.

The clock is injected (`now`), so every rule is tested with exact timestamps.

## 5. Face, metrics and MCP selection

- The state `status` is the effective status of the **focus session**, not the global aggregate. Model,
  agent, tokens, tools and chronometer already came from that session; the face now follows the same
  row, including under a manual selection and an interaction override. `activeSessions`, pending
  interaction counters and notifications stay global. OFFLINE and terminal-notification precedence are
  preserved.
- MCP snapshots are kept **per IPC peer**. The focus session's owner peer is authoritative; a known
  owner without a snapshot is unknown and the firmware shows `--` (never another peer's list and never
  `0/0`). With no focus, a single peer is unambiguous and shown; two peers are ambiguous and hidden.
  A peer's view expires when it disconnects, becomes degraded or is dropped as stale. Real MCP names
  are still replaced by the shared alias map before the registry.

## 6. Wire projection (`bridge/src/state/sessions.ts`, `privacy.ts`)

- The window holds the focus ±1 row, clipped to four rows; `total` still reports every tracked session.
- `active` counts live sessions with an active effective status.
- Per-row tokens use a `k` bitmask; both counters must be known, otherwise the row shows `--` and the
  cumulative total becomes partial (`tp=1`, rendered `65.7k+`).
- `tt` sums every tracked session in 64-bit and is omitted when nothing is known: an unknown value is
  never turned into zero.
- The privacy filter rebuilds every row field by field, validates the alias grammar and the status enum,
  truncates the model to 20 Latin-1 bytes and drops an invalid row instead of forwarding it.

## 7. Firmware

- `SessionBoard` / `SessionRow` (`include/BuddyState.h`) mirror the wire; `StateManager` replaces the
  board atomically after validation.
- `ProtocolParser` accepts `sessions` only with strict types, ascending `S01..S64` aliases, `k`/`ti`/`to`
  coherence, focus and manual inside the window, `tp` only with `tt`. Any violation is a `BoundsError`;
  the previous board is untouched.
- `hello.caps` now advertises `sessions.list`. The device emits `triple` only after a valid `sessions`
  frame, so a Phase 4.1 bridge never receives an unknown gesture.
- `TouchManager` adds `Triple` without delaying a single tap: the second release is held 240 ms
  (`kTripleWindowMs`); a third press inside that window becomes Triple on release, or Long if held,
  keeping the long press exclusive. Double is delayed by 240 ms, single is unchanged.
- `ScreenManager` jumps to SESSIONS on `triple` and shows a localized AUTO/MANUAL toast when the bridge
  changes the mode (including the fallback after a vanished pin).
- SESSIONS screen: two header columns, three 30-px rows, focus background + accent bar, per-row tokens,
  `TOTAL`, mode line with the alias range, footer with the source and the client count when > 1.
- Buddy indicator: one `Small` line at y=44 (`2/3 ACTIVE`, `MANUAL FOCUS S02`), above the visor, with no
  change to the face, the state line, the identity or the footer.

## 8. Limits

| Limit | Value |
| --- | --- |
| Sessions tracked | 64 — effective and hard limit (alias pool) |
| Aliases | `S01`..`S64` |
| Rows per frame | 4 (3 drawn) |
| Line | 2048 B including LF, checked before send; the window shrinks defensively |
| `focusHoldMs` | 1000..60000 |
| Detached TTL | 5 min |
| Session TTL | 30 min |

## 9. Compatibility

| Combination | Behaviour |
| --- | --- |
| New bridge + Phase 4.1 / RC1 firmware | No `sessions` frame (no cap); six screens and four gestures unchanged. |
| Old bridge + new firmware | No `sessions` frame; the seventh screen shows an empty state, `triple` is a no-op and never sends a frame; all historical behaviour preserved. |
| New bridge + new firmware | Full feature. |
| Windows named pipes / Linux sockets | Transport independent; peer count and ownership work the same. |

The simulator previously rejected a cap-advertising bridge's `config` because `language`/`quietMode`
were required. That is a real defect in the repository at the start of this work: `validateConfig` now
accepts their absence, which is what the `config.partial` capability means. Without it, a device that
advertises the capability could never complete the handshake in the simulator.

## 10. Configuration

`config.local.json` gains one optional field:

```json
{ "focusHoldMs": 5000 }
```

Validation rejects anything outside 1000..60000. Nothing else changes for existing installations.

## 11. Tests and reproduction

```sh
./scripts/qa.sh --coverage --firmware      # typecheck, lint, all suites, firmware build
cd bridge && npm test                      # 201 tests, includes focus/sessions/multi-session
bash firmware/test/host/run.sh             # parser, gestures, localization, fuzz
cd tools/ui-preview && python3 preview.py --sheets
```

Evidence and raw results: [evidence/multi-session-tests.md](evidence/multi-session-tests.md).

## 12. Known limitations

- The VMware campaign recorded in §8 of the evidence validated the seventh screen, the frame ACKs, the
  short/double/triple/long gestures and the AUTO/MANUAL focus cycle on the device. Still **NOT
  VERIFIED**: two IPC peers (`clients=2`), permission/question priority over a manual pin, fallback
  after a session closes, EN/FR/DE and QUIET on the device, auto-return, `very_long`, soak, endurance
  and cold boots. Final hardware acceptance stays on a native physical host (Phase 6 rules).
- The 240 ms triple hold was judged on the device: a deliberate fast triple is recognised, while a
  natural tapping speed produced `double` + `short`. The window was not changed; it is a candidate
  adjustment before final acceptance.
- The client type is `cli` for both a terminal and an IDE-integrated terminal; no reliable
  differentiation exists in the OpenCode v2 public API and none is invented.
- A detached session keeps its last counters; if it is pruned after 5 min its tokens leave the
  cumulative total. The scope is displayed as "TOTAL" and documented here.
- Windows named pipes are not native-tested in this session; the feature adds no transport code.
