# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project adheres
to [Semantic Versioning](https://semver.org/spec/v2.0.0.html) from its first release.

## [Unreleased]

### Firmware — Thinking/Working animation loop (2026-12-07)

- Keep the Buddy's eyes and the three activity dots animating in a time-driven loop while
  **Thinking** or **Working** is reported, with no new OpenCode/bridge event and no blocking delay:
  everything derives from the monotonic clock, so a repeated snapshot never restarts the animation.
  The pupils now glance dot to dot ("Stepped emphasis", see `docs/design/buddy-expressions.md`) and
  the lit activity dot carries the accent colour instead of only a 1 px radius change. The working
  bars are unchanged.
- Paint a reported state change (Thinking → Working, …) in the same loop iteration instead of at the
  next frame interval. Leaving Thinking/Working (Idle, Offline, another screen) stops the active
  loop and the new state renders with its own cadence. Quiet mode still pins the face to its static
  look and is pixel-identical to before.
- Do not push a frame to the panel whose 220 x 220 canvas is byte-identical to the frame already on
  the panel (FNV-1a 64-bit comparison after rendering). This removes the redundant full-screen
  refreshes that dominated the 40 ms active cadence; SPI and loop headroom return while the visible
  motion is unchanged. Diagnostic `fps=`/`push=` counters now count panel pushes, not render calls.
- Preview sheets under `docs/design/previews/` were regenerated with `python3 preview.py --sheets`:
  the Thinking/Working cells carry the new motion, and the stale System-screen firmware glyph was
  brought in line with `kFirmwareVersion` ("0.2.0" → "0.2.1"). No screen, layout, typography, palette
  or coordinate changed otherwise. Not hardware-validated; acceptance on a real Buddy is pending.

### Firmware 0.2.1 — path-clean distribution candidate (2026-12-04)

- Bump the firmware version from 0.2.0 to **0.2.1** (protocol major unchanged at 1, no functional,
  protocol, graphic or layout change).
- Close the personal-path finding of the 0.3.0 kit for this candidate: the application image is built
  in an isolated workspace with `-ffile-prefix-map` / `-fmacro-prefix-map` / `-fdebug-prefix-map`
  translating the build workspace, the toolchain home and the framework packages to neutral
  prefixes. The validated multi-session image `e7149e62…` (0.2.0) and RC1 are unchanged and remain
  preserved; the 0.3.0 kit remains blocked.
- The candidate image (`effd6bdd…`, 419 696 B, DIO/80m/4MB, rotation 0) is **not hardware-validated**;
  its only visual difference from the 0.2.0-based preview is the version glyph on the System screen
  (246/288 preview images pixel-identical, 42/42 differ only in that glyph).
- The blank-board kit candidate is complete and passes `verifyKit` and the fake-esptool end-to-end
  flow; no board has been flashed.

## [0.3.0] — Pilot Edition (2026-12-03)

### Pilot distribution

- Add the 0.3.0 Pilot Edition host distribution: Linux x64 and Windows x64 portable archives containing
  the bridge 0.3.0, the unchanged OpenCode plugin 0.1.1, runtime-only dependencies, the installer,
  documentation, license texts and SBOM.
- Add a read-only `doctor` CLI to the bridge: Node.js, Buddy configuration, OpenCode CLI, IPC
  runtime/lock, Espressif USB enumeration and Linux serial permissions. It never opens the port,
  writes a file or uses the network.
- Extend the portable installer with an upgrade-retained previous app, `--rollback`, an optional
  systemd `--user` unit (written by default, enabled only with `--enable-service`), `--diagnose`,
  cleaner uninstall, and a Node.js 22+ preflight.
- Add PowerShell install/uninstall/rollback/doctor wrappers. The named-pipe host is compiled on first
  install with the in-box .NET Framework compiler; the cross-built Windows archive is labelled
  non-native in `BUILD-INFO.json`.
- Add the blank-board ESP32-C3 provisioning kit: bootloader `0x0`, partition table `0x8000`, OTA
  selector `0xe000`, application `0x10000`, a manifest of sizes and SHA-256, and a provisioning CLI
  with board registration, compatibility/blank checks, a dry-run default, explicit per-board
  confirmations, write and independent read-back. NVS, app1, SPIFFS and coredump are never written.
- Reuse the validated multi-session application `e7149e62…` (419 696 B, firmware 0.2.0) byte-for-byte;
  RC1 `dd7d1d57…` and the Phase 4.1 rollback remain preserved. No firmware source, screen, gesture,
  protocol or privacy filter changed.
- Add QUICKSTART in English, French and German, a printable trilingual gesture card, a per-board
  manufacturing checklist, release notes and a known-gaps document.
- Add `scripts/build-firmware-kit.mjs`, `scripts/provision-esp32.mjs`, `scripts/collect-licenses.mjs`,
  `scripts/audit-distribution.mjs`, `scripts/test-pilot-release.mjs` and
  `scripts/build-pilot-release.mjs`, with host-side tests.

### Known limits

- The preserved validated `firmware.bin` embeds Arduino core source paths containing the build
  operator's home directory. The Linux/Windows host packages are clean; the provisioning kit is
  blocked for handover pending a Product Owner decision (accept the closed-pilot risk or authorize a
  path-clean rebuild and its hardware validation).
- No enclosure STL/STEP/3MF model exists in the repository; the printable shell is a distribution gap.
- Windows native validation is pending; the archive was cross-built from Linux.
- The provisioning kit was not exercised on new hardware; no board was flashed.

## [Unreleased]

### Multi-session dashboard and manual focus (2026-11-29)

- Add a seventh **SESSIONS** dashboard: bounded window of four rows (three drawn), stable
  `S01`..`S64` aliases, per-session model/status/tokens, focus row, `TOTAL` of every tracked session
  (partial sums shown with a trailing `+`) and an AUTO/MANUAL mode line with the alias range.
- Add a deterministic focus policy: AUTO keeps the priority ladder plus a `focusHoldMs`
  anti-oscillation hold (default 5 s, configurable 1..60 s); a pending permission/question and a
  finished focus still switch immediately. MANUAL pins a session, is temporarily overridden by
  another session's interaction and restored afterwards, and falls back to AUTO when the pin
  disappears. `very_long` (preference reset) and a bridge restart return to AUTO.
- Add the `triple` gesture without delaying a single tap: the second release is held 240 ms; Long
  stays exclusive. The gesture is only emitted after a `sessions` frame, so older bridges never see
  it, and it is a no-op against them.
- Extend NDJSON v1 additively: `sessions` (B→D) behind the `sessions.list` capability and
  `interaction.gesture="triple"`, `screen=6`. RC1 / Phase 4.1 firmware receives no new frame; the
  new firmware keeps all six historical screens and four historical gestures with an old bridge.
- Detach a session instead of closing it when its peer disconnects, goes stale or degrades: it stays
  visible as OFFLINE for 5 minutes, never takes focus, never counts as active and never keeps an
  unresolvable prompt.
- Store the client type (`app`) and owning peer per session for diagnostics only; no client, peer or
  session id is sent to the device.
- Add a discreet Buddy indicator (`2/3 ACTIVE`, `MANUAL FOCUS S02`) at y=44 that leaves the face,
  state line, identity and footer untouched.
- Fix `config.partial` compatibility in the protocol validator: a `config` without `language` and
  `quietMode` is valid, which the capability means. A cap-advertising simulator could not complete a
  handshake before this fix.
- Update the simulator (sessions reception, triple emission), add 32 bridge tests, 19 firmware parser
  assertions, a deterministic triple-tap suite, 4 preview tests and new protocol vectors.
- Add the multi-session preview sheets under `docs/design/previews/multi-session/`; the six
  historical sheets stay pixel-identical apart from the required seventh pagination dot.
- Build the experimental firmware (419 696 B, `sha256 e7149e62…`, RAM 22 828 B, flash 384 614 B) and
  archive it **apart from RC1**, which is unchanged.
- Flash it application-only at `0x10000` under explicit authorization and validate it on the device
  in a VMware development campaign: handshake, ACKed `sessions` frames, short/double/triple/long and
  the AUTO/MANUAL focus cycle. This is not the final hardware acceptance: two IPC peers, interaction
  priority, close fallback, device languages/QUIET, soak and cold boots remain open.

### Phase 6 Checkpoint B — native Windows integration (2026-11-27)

- Create a current-user-only Win32 pipe with remote clients rejected and publish credentials
  inside a validated private runtime directory after binding.
- Build the Windows x64 portable ZIP and point project configuration at the installed plugin.
  Reinstall and uninstall target owned files and preserve project backups.
- Resolve the native Espressif USB parent's serial and add a PowerShell QA gate.
- Verify real OpenCode 2.4.2 data through Windows IPC. The selected device's exclusive
  COM open is blocked. Hardware acceptance remains open.

### Phase 6 Checkpoint A — native base and installation (2026-11-27)

- One bridge/plugin with platform adapters: shared IPC message/auth/lock logic, Unix socket
  preserved, Windows Named Pipes with a per-user runtime descriptor and 256-bit token. Named-pipe
  ACLs are best-effort `icacls` and **not native-verified**.
- Deterministic ESP32 `303a:1001` discovery with explicit `deviceSerial`/`port` selection and a
  clear multiple-device error; discovery never opens unrelated devices or flashes.
- Strict cross-platform configuration schema (unknown keys rejected), platform config paths, device
  selection, MCP aliases, startup/diagnostics fields.
- JSONC-preserving OpenCode plugin installer: dry-run default, backup, idempotence, targeted
  uninstall, isolated fixtures; no real global configuration changed.
- Portable Linux app tree with compiled bridge, runtime-only SerialPort prebuilds, launchers,
  supervisor with bounded backoff and user-scoped installer; Windows scripts prepared, not
  native-validated.
- Startup definitions (systemd --user / hidden Windows Startup) generated only to an explicit
  output; no real service registered.
- Firmware manifest `firmware/rc1-manifest.json` and read-only verifier; app-only versus initial
  full installation documented; **no flash**.
- Automated tests for IPC paths/endpoint/ACL command, discovery, configuration, JSONC install,
  autostart, supervisor and firmware manifest; Linux QA remains green.
- No hardware validation, no cold boots, no soak/endurance, no GitHub operation. Checkpoints B/C/D
  are not authorized.

### Phase 5 closure — software accepted, hardware validation deferred (2026-11-27)

- Product Owner verdict: **SOFTWARE ACCEPTED — HARDWARE VALIDATION DEFERRED**. The USB blocker is
  **not** declared resolved.
- The Windows-host + VMware Ubuntu USB-redirection setup is **not** retained as the reference
  environment for hardware acceptance. VMware is **not** confirmed as the root cause; the cause
  remains unproven.
- RC1 `dd7d1d57…` (413 344 B) is frozen. The clean rebuild `f9cc72ee…` is code/data-identical (only
  the ELF SHA and image validation hash differ). Phase 4.1 `2ff67b71…` remains the verified device
  baseline.
- All artifacts are preserved outside the build trees: Phase 4.1, RC1, the rebuild, two full 4 MiB
  backups (`c58f4cca…`, `25c1d7ff…`) and every diagnostic image. No historical failure evidence was
  deleted.
- USB diagnostics, experimental HWCDC/driver changes, cold-boot/reconnection campaigns, hardware
  benchmarks, soak/endurance and experimental flashes stop in the current environment. Phase 6
  hardware validation will run on native physical Windows/Linux without USB virtualisation.
- Phase 5 hardware gates are transferred to Phase 6: 20 cold boots, 10 USB reconnections, 10 software
  and 10 bridge restarts, 3600 s soak, 28 800 s endurance, six-screen/EN/FR/DE/gesture/preference
  checks and the Session/Tokens hardware timing matrix.
- Phase 6 is **planned only** (`docs/phase-6-plan.md`); implementation awaits the next Product Owner
  instruction. No GitHub operation, no flash, no Phase 6 implementation.

### Phase 5 — diagnostic campaign (2026-11-27)

- Phase 4.1 baseline before any flash: 60 s / 300 s / 900 s **3/3 PASS**, 0 retry, 0 invalid,
  0 reconnect.
- Authorised diagnostic `3646d4ce…` flashed application-only at `0x10000` with esptool 5.7.0
  `--no-stub`; write, independent read-back and `verify-flash` matched. The first opening failed
  (ready, 0 ACK, 3 retries); the device reported `rx_bytes=16`, `rx_lines=0`, `dropped=26`,
  `hello=24`, `hb=24`. The diagnostic image's direct `Serial.printf` was an instrumentation
  confounder.
- Rollback to `2ff67b71…` verified. The release 4.1 bridge also failed the first two sessions after
  the reset without diagnostics; a real power cycle (USB device 22) restored the handshake.
- Diagnostic instrumentation was corrected in diagnostic-only builds: dedicated TxBuffer, chunked
  flush, histogram/bench commands. `fix3` (`3689b828…`) showed `hb=0` but 26 pre-link hellos
  (`hostConnected()` is enumeration-based), `rx_bytes=16`. `fix4` (`0b57ca8c…`) gated on the first
  host byte: `hello=0`, `rx_bytes=0`, bridge “no hello received” — the gate deadlocks when RX is dead.
- The USB CDC RX stall is **not root-caused**; workaround is a real power cycle/replug. No validated
  release fix. The experimental USB policy was reverted (`d564f48`); the release source reproduces
  RC1 code (fresh build `f9cc72ee…`, 0 code/data differences vs `dd7d1d57…`). RC1 `dd7d1d57…`
  remains the stable candidate; no final RC flash.
- Partial hardware renderer sample: Buddy offline 46.6 ms average, p50/p95/p99 46.0 ms; the
  six-screen matrix and Session/Tokens timings remain unmeasured. Preview equivalence stays 288/288.
- Open gates: power-cycle recovery, USB RX root cause, 20 cold boots, 10 USB reconnections, 3600 s
  soak, 28 800 s endurance.

### Phase 4.1 final acceptance (2026-11-27)

- Installed image read back at `0x10000` and matched the release
  `2ff67b7180779354d785b07efd758920892cd0f381ab6ed3519c3fffee88caa2` (411 232 B).
- 4.1 baseline: bridge **103/103**, plugin **24/24**, protocol 12/14, firmware host 4/4, preview
  8/8, simulator PASS.
- **10/10** software resets (esptool watchdog, not power cycles), **10/10** bridge restarts and a
  60 s delayed bridge start: hello, ACK 1/2 and state on the first attempt, 0 retry, 0 error,
  0 invalid frame, 0 resync.
- **3600 s MOCK soak PASS**: 5990 TX / 5982 RX frames, 4193 ACKs, 0 ACK timeout, 0 device error,
  0 resync, 0 reconnect; 3591 state and 600 MCP frames; 12 MCP servers with 8 details, three
  sessions, all active states, permission/question lifecycles, large tokens; RSS 76.8–87.0 MB with
  the last sample below the first. Evidence: `docs/evidence/phase-4-1-soak-evidence.md`.
- Review of the USB corrections (`docs/evidence/phase-4-1-usb-review.md`): framing recovery bounded
  and fully re-validated, sequence protected, queues bounded. One weakness found and fixed:
  a partial handshake ACK (ready only) no longer releases the snapshot (`c4db0b3`, 124/124 tests).
- **Not executed**: 20 genuine cold boots and 10 USB reconnections (explicit Product Owner
  decision); the six-screen visual tour was not re-run on this image (no renderer change since the
  Phase 4 physical validation).
- Final state: device LIVE with real OpenCode 2.4.1 data, MCP 8/12, no diagnostic image, no GitHub
  operation, no Phase 5 work in this acceptance.

### Fixed — Phase 4.1 USB CDC cold-boot handshake

- Root cause of the Phase 4 hardware blocker: a fragment of the device's own USB CDC transmission is
  delivered into its RX at cold boot and prefixes the first host frame. The parser rejected the
  merged `ready`; `config` became a gap and no ACK was sent.
- `a68fc1f` firmware: bounded frame resynchronisation behind an invalid prefix (at most four `{`
  candidates in the first 192 bytes, peer type required, `framingResyncs()` counter); RX is drained
  while `hostConnected()` is false so self-echo never reaches the line buffer.
- `2509de8` bridge: an unacknowledged `ready`/`config` is replayed every 2 s (max 3, `ready` restarting
  at seq 1) before the 7 s reopen; cleared by the handshake ACK.
- Tests: bridge **103/103**, plugin **24/24**, protocol 12 valid/14 invalid, firmware host four
  suites (protocol incl. new prefix cases), preview 8/8.
- Final image `2ff67b7180779354d785b07efd758920892cd0f381ab6ed3519c3fffee88caa2` (411 232 B,
  22 604 B RAM / 376 734 B flash) written at `0x10000` and verified; bridge LIVE with real OpenCode
  2.4.1 data, 0 device error, 0 resync.
- Evidence: `docs/phase-4-1-report.md`, `docs/evidence/phase-4-1-usb-diagnostics.md`,
  `phase-4-1-ab-matrix.md`, `phase-4-1-hardware-validation.md`, `phase-4-1-soak-test.md`.
- Verdict: **PASS WITH RESERVATIONS** — the 20-cold-boot series and the 3600 s soak on the installed
  image were not completed; they are the Phase 5 entry gates.

### Added — Phase 4 developer dashboard and localization

- Six-dashboard completion: session-scoped model/agent/duration/status, `SESSION TOTAL` (never
  context), deduplicated tool counters, complete MCP totals with an `n/total shown` subset caption,
  and a seven-row System screen with the optional OpenCode version.
- English/French/German localization centralized in `firmware/src/Localization.cpp`; composed Latin-1
  accents over the pinned ASCII fonts; language switching without reboot; persisted NVS language.
- Device preference workflow documented: existing gestures unchanged, local `config.local.json`
  overrides for language/quiet, new bounded `autoReturnSeconds`, MCP names still private by default.
- Optional protocol field `versions.opencode` behind the `state.opencodeVersion` hello capability; the
  schema now documents the existing `hello.caps` array. Older firmware continues to work.
- Wide token totals: when `input + output` exceeds uint32, the bridge omits `total` and the device
  derives it in 64-bit instead of sending an understated value.
- Native 240×240 preview sheets for EN/FR/DE, missing/extreme/offline/interaction/LIVE fixtures, the
  12-server/8-detail MCP case, quiet mode and a Phase 3.1 before/after comparison.
- Tests: bridge **102/102**, plugin **24/24**, protocol 12 valid/14 invalid, firmware host four suites,
  preview 8/8. Release build SUCCESS: 22 604 B RAM, 376 260 B flash,
  sha256 `741dcb5bd23f599be69296ab5c054abefdcff75c70fdf156389fc228e51ace6e`.
- V02: an individual token counter wider than uint32 is reported as unknown and the total is omitted,
  never clamped, wrapped or used to drop the whole usage event. V04: the OpenCode version is shown
  only when all connected peers agree; otherwise `--`.
- USB boot robustness: the bridge drains the no-host hello/heartbeat backlog (2.5 s settle), primes
  the CDC endpoint, delays the handshake 1 s, reopens on a missing ACK, ignores duplicate heartbeats
  and re-sends ready on a handshake resync (`1b43a6a`).
- **Phase 4 hardware validation: FAIL / BLOCKER.** The image was flashed/verified and its EN/FR/DE
  screens, preferences, gestures, auto-return and MOCK layouts were physically verified. On multiple
  cold boots the Phase 4 image never ACKed `ready`/`config` (USB CDC RX); the Phase 3.1 control
  handshakes immediately. The Phase 4 image was removed and the Phase 3.1 release
  `280166888f05871faa43da3c44c2f6fdf997c06efc6d19d86373d53bfe0e12ad` restored and verified; the
  bridge is LIVE. Phase 5 must isolate the USB RX regression before retrying acceptance.
- Performance (diagnostic image): Buddy 47–48 ms / 20 FPS; Tools/MCP/System ~33 ms; Session/Tokens
  ~90–100 ms (Phase 5 optimization); heap 245 636–245 780 B, max block 225 268 B, 0 TX drops.

### Verified — Phase 3.1 hardware validation

- Release image `280166888f05871faa43da3c44c2f6fdf997c06efc6d19d86373d53bfe0e12ad` flashed
  application-only at `0x10000` with esptool 5.7.0 `--no-stub`, write and independent read-back
  verified; bootloader, partitions and NVS untouched. Full pre-flash dump preserved.
- 61-minute release soak (MOCK stress, explicit): 3 647 state frames, 7 295 ACKs (avg 65 ms, max
  490 ms), 0 expired, 0 resync, 0 steady-state error, RSS constant at 56 404 kB, all nine states.
- Diagnostic run: heap 245 812 B and max block 225 268 B constant; FPS average 18 / max 21; render
  average 47.2 ms / max 48.1 ms; 0 TX drops. Partial duration (4.5 min) due to a physical USB
  re-enumeration; documented.
- Physical validation: QUIET persisted across bridge restart, MCU restart and USB replug; very-long
  press reset verified; long/short gestures logged on the release.
- Tokens: bridge equals the focus session's `GET /api/session` values exactly (65 161 507/102 508 and
  68 329 545/104 045); no aggregation, no double counting.
- Final test baseline: bridge **87/87**, plugin **24/24**, protocol PASS, firmware host PASS, release
  build SUCCESS.
- Known limitation: a USB power-cycle can produce one transient `E_PARSE` + resync while the device
  boots; automatic recovery in ~2 s. Bridge restarts with the device running are clean.

### Fixed — Phase 3.1 validation follow-ups

- A LIVE session with eight MCP servers exposed a 987-byte state+MCP burst every second that
  overflowed the device RX queue and caused an E_PARSE/resync loop. The MCP detail is now sent on the
  next tick and only when it changes; a resync adopts the device's `expected` sequence. Verified live
  with 0 error / 0 resync (`e800aae`).

- State frames respect `stateIntervalMs` instead of being sent on every 100 ms tick under load; this
  removed the stress `E_PARSE`/resync.
- A second bridge is refused before it opens the USB port (the lock is taken by LiveSource first).
- The MOCK stress adapter stays on one session per 12-phase cycle, resolves every interaction/tool and
  no longer leaves the display on Permission for the whole run.
- The first snapshot is withheld until the device acknowledges `ready`/`config`.

### Fixed — Phase 3.1 independent audit remediation

- **F01** — pending permissions and questions are derived priority, not a stored status; request
  identifiers are deduplicated and synchronized from `ctx.permission.list()`.
- **F02** — sessions are owned per OpenCode peer; one peer disappearing no longer hides another peer's
  sessions, and a terminal notification survives its producer for the TTL.
- **F03** — tokens are the focus session's, not a sum over every session; unknown counters stay `null`.
- **F04** — one lifecycle per tool call: missing start, duplicate outcome, interruption, session removal
  and deterministic bounded eviction are covered.
- **F05** — the plugin supervises `ctx.event.subscribe()`, reports `source=ok|degraded` and resubscribes
  with bounded backoff without ever blocking OpenCode.
- **F06** — connection generations and one snapshot timestamp order reconnects; the backlog is dropped
  on connect, live events are queued during a snapshot, and queue/socket buffers are bounded.
- **F07** — a PID lock protects the token and socket; the runtime directory must be a real user-owned
  0700 directory; symlinks and non-socket paths are refused; IPC limits are UTF-8 bytes.
- **F08** — firmware frames are staged in a bounded 2048-byte `TxBuffer` and partial serial writes are
  retried; the bridge clears ACKs per protocol session and expires unacknowledged frames after 10 s.
- **F09** — MCP snapshots replace the list, totals cover the complete list, details stay capped, and
  MCP values are cleared when OpenCode goes offline.
- **F10** — `config.language`/`quietMode` are optional behind `caps:["config.partial"]`; the device keeps
  its preferences and the bridge sends legacy fields only to older firmware.
- **F11** — the most recently active session wins at equal priority; model, agent, timer, tokens and
  tools describe the same session.
- **F12** — NVS preferences are written only when the value changes.
- **F13** — plugin diagnostics are opt-in, private (0700/0600), capped and sanitized; docs contain no
  paths, proxy or board identifiers.
- **F14** — explicit ownership: foreign locations, unknown sessions and location-less `session.created`
  are rejected; only `mcp.status.changed` is a global allowlist entry.
- Additional: USB discovery is re-run on reconnect, terminal notifications survive peer loss, reordered
  events cannot revive a session, sessions expire after 30 minutes (bounded registry).
- Tests: bridge **81/81**, plugin **24/24**, protocol PASS, firmware host PASS (protocol, gestures, TX),
  firmware build SUCCESS (22 572 B RAM, 372 182 B flash, sha256 `2801668…`).
- **The firmware was not flashed.** Hardware validation of F08/F10/F12 is pending approval; the current
  image keeps receiving the legacy config fields and remains operational.

### Added — Phase 3, real OpenCode v2 integration

- `plugin/opencode-buddy`: dependency-free OpenCode 2.4.1 server plugin. Subscribes to
  `ctx.event.subscribe()`, filters on the event's `location.directory`, projects an allowlist of fields
  and forwards them over a local Unix socket. Never blocks the host; reconnects with 1 s → 15 s backoff.
- `bridge/src/ipc`: Unix-socket server in a 0700 directory, socket and token file in 0600, 256-bit
  per-run token checked in the first frame, bounded lines (8 KiB), rate limit (200/s, burst 400), up
  to eight authenticated peers (one per OpenCode location).
- `bridge/src/live`: live source that validates every message with the existing default-deny
  normalizer, anonymises MCP names (`MCP-1…8`) unless `allowRealMcpNames`, and invalidates sessions
  and pending counters when a peer disappears or stays silent for 15 s.
- `npm run live` / `npm start` (LIVE, default) and `npm run diagnose:opencode`.
- `scripts/install-buddy-plugin.mjs`: prints the exact configuration change, never rewrites the global
  OpenCode configuration; `--project DIR` writes a project-local config with a backup.
- `docs/opencode-v2-event-mapping.md`, `docs/opencode-integration.md`, `docs/plugin-installation.md`
  and the Phase 3 reports/evidence.

### Fixed — execution duration on the Session screen

- The chronometer no longer stays at 00:00 when the bridge attaches while an execution is already
  running: the plugin snapshot restores the start from `Session.Info.time.busy`, and the bridge falls
  back to the first phase event when even that is missing.
- The duration now measures one execution: it runs while active, freezes on the terminal value for the
  notification TTL, and returns to zero once the session is idle. A start left over from a previous
  execution can no longer leak into the next one.
- 4 bridge tests and 2 plugin tests added; bridge 56/56, plugin 13/13, typecheck clean.
- Diagnostics now include `elapsed=` in the state lines and the forwarded event kind at debug level.

### Fixed — plugin diagnostics and installer

- `npm run diagnose:opencode` now reads the global configuration **and** every project
  `opencode.json`/`opencode.jsonc` between the working directory and the repository root, so a
  project-local install reports `plugin configured (project)` instead of a false WARN. JSONC comments,
  the legacy `plugin` key and object entries are supported; a non-array `plugins` value fails loudly
  instead of being read as an empty list.
- `scripts/install-buddy-plugin.mjs` no longer presents a restart as mandatory and states the verified
  project-entry behaviour.
- 7 new tests (`bridge/test/opencode-config.test.ts`); bridge suite 52/52, typecheck clean.

### Fixed — plugin installation documentation

- `docs/plugin-installation.md` no longer presents `opencode service restart` as mandatory for a
  project-local plugin entry: on OpenCode 2.4.1 the running server picked it up without interrupting
  the agent session (verified, `docs/evidence/phase-3-plugin-reload.md`). The global configuration and
  plugin removal still require a restart, and the document says so.
- `docs/troubleshooting.md` now states the exact verified scope of configuration reload.

### Fixed — MCP radar on real data

- `mcp.status.changed` carries the changed server **name** only. The plugin now treats it as a
  trigger and re-queries `ctx.mcp.list()`, which is the only status source.
- The bridge caps the outbound server list at eight entries (protocol and firmware limit) while
  keeping the true `online`/`total` counts. Verified live: `mcp online=7 total=12`.

### Fixed — integration defects found on real data

- The plugin snapshot restored sessions from other projects served by the same OpenCode server
  (31.9 M input tokens at connect). Sessions are now scoped to the plugin's location and to the last
  15 minutes.
- `permission.list` is session-scoped; the snapshot asks per restored session and tolerates absence.
- MCP server names are anonymised before the registry so a real name cannot reach the USB protocol.

### Changed — companion display

- Redesigned all twelve expressions and six circular pages with shared indexed colors, fitted
  typography and a procedural optical face. Quiet mode holds a still expression.
- Dashboard counters preserve individual field availability. Wide derived token totals, independent
  context utilization and explicit bridge readiness carry through to the display.
- Added a loopback mock preview using the firmware renderer and local PNG review sheets.

### Fixed — Phase 2 hardware validation findings

- The device now re-announces `hello` while no bridge session is established, so a bridge started
  after the device boot can handshake; opening the USB port does not reliably reset the board.
- The device announces only while a USB host is attached, preventing buffered `hello` frames from
  being replayed as a burst that overflowed peer buffers.
- The bridge ignores a repeated `hello` with the same `boot` counter within 2 s of the handshake,
  which removes the redundant snapshot burst.
- The bridge no longer sets `dtr`/`rts`: this native USB CDC port rejects it with "Operation not
  supported" and the resulting port event was read as a fatal error.
- A serial port error is now handled as a link loss with backoff instead of a permanent `error`
  state, and an intentional `stop()` no longer logs a reconnect.
- `--log-level` is available on the bridge CLIs for hardware diagnosis.
- The USB CDC RX queue is enlarged to 1024 bytes in `setup()`: the core default of 256 bytes overflowed
  while a full-screen render blocked the loop, losing bytes mid-frame (`E_PARSE` + `resync`). 4096 was
  tried and left one unit unable to receive; 1024 is the validated value.

### Changed — display orientation and enclosure

- Panel rotation is now `kDisplayRotation` (`Config.h`), set to **1** (90°) for the printed PLA
  enclosure. The canvas is square and centred, so the layout does not change with rotation.

### Changed — Phase 2 board swap

- A second ESP32-C3 (rev v0.4, 4 MB XMC flash) replaced the validation unit. It was flashed with the
  complete image (bootloader, partition table, `boot_app0`, application), verified region by region.
- The Phase 1 4 MB dump belongs to the previous unit and must not be restored to the new one.
- `--after hard-reset` does not start the application on this board (RTS is not wired to EN); use
  `--after watchdog-reset`.

### Added — Phase 2 (USB protocol, bridge and simulator)

- Ratified NDJSON protocol v1: envelope, ten message types, field ownership, sequencing, ACK,
  resync, bounds, error codes, plus a normative JSON Schema, eleven examples and shared test vectors.
- Firmware `ProtocolParser` (no Arduino dependency) with bounded parsing, atomic state application,
  sequence/ACK/resync handling and encoders; host tests consume the same vectors.
- `SerialManager` refactored to non-blocking framing with a 2048-byte bound including the newline and
  overflow recovery.
- `bridge/`: TypeScript/Node.js bridge with validator, codec, transports, Espressif USB discovery,
  per-session registry, deterministic reducer, metrics deduplication, privacy projection, normalizer,
  mock adapter, device simulator and `mock` / `diagnose` / `simulate` CLIs.
- 33 automated TypeScript tests, firmware host tests and a protocol validation script.
- `bridge/README.md`, `simulator/README.md`, `docs/phase-2-report.md`, `docs/handover-phase2.md` and
  Phase 2 build/test evidence.
- Phase 2 build: **372 100 B flash (28.4 %)**, **20 412 B static RAM (6.2 %)**, image 406 368 B,
  SHA-256 `880f1444…09553cc4`, clean build 19.14 s, no warnings from Buddy sources.

### Changed — Phase 2 decisions

- The device owns the USB link and the firmware version; the bridge never sends `connection.usb` or
  `versions.fw`, and both are rejected if present.
- A missing required field maps to `E_PARSE`; a present out-of-range value is clamped and reported as
  `E_BOUNDS`.
- The bridge keeps one persistent serial connection (opening the port resets the ESP32-C3), gates
  writes behind a valid `hello`, and reconnects with 1/2/4/8/15 s backoff.
- Free-form serial diagnostics are disabled in the release build to protect the NDJSON stream.

### Changed — Phase 2 USB write path and validation tooling

- The firmware now writes each NDJSON frame and its newline in a single call through `FrameWriter`,
  checks the return value, and counts short writes, so a partial frame can never be glued to the next
  one. Host tests cover exact fit, one byte short, short write and oversized frame.
- `Serial.setRxBufferSize(1024)` stays; 4096 is documented as unvalidated and unsafe.
- Over-long `model` (40) and `agent` (24) values now return `E_BOUNDS`, matching the bridge validator;
  wrong types stay `E_PARSE`.
- The bridge records per-type send/receive counters (`bridge.stats`) and warns on `resync`, so a soak
  can compare what was sent with what the device acknowledged.
- New `stress` mock scenario: three sessions, continuous transitions, permissions, questions, retries,
  compaction, MCP changes and maximum-length text, used for the one-hour soak.
- `docs/evidence/phase-2-usb-validation.md` records what the core really does, including that the loop
  watchdog is disabled and that the cause of the earlier reset is NOT VERIFIED.
- `docs/phase-3-ipc-design.md` compares Unix socket, named pipe and TCP loopback for the future plugin
  transport and recommends a peer-credential-verified socket per platform.

### Verified — Phase 2 hardware validation

- The image ran on three ESP32-C3 boards: handshake, ACK per applied message, heartbeats, reconnection
  and all five mock scenarios with zero protocol error after the fixes.
- The 90° rotation was confirmed correct by the Product Owner for the printed PLA enclosure.
- Still open: a one-hour soak on the final image, and heap/FPS measurement with the diagnostic build.
  See `docs/evidence/phase-2-hardware-validation.md`.

### Added — Phase 1 validation, rollback and Phase 2 plan

- Hardware validation evidence: build, heap, render timing, FPS, 15-minute soak, five software
  restarts, gesture telemetry and human observation.
- Full 4 MB backup and verified restore of the reference firmware, with a rollback record.
- `docs/phase-2-plan.md`: protocol ratification, firmware parser, TypeScript bridge, simulator and
  test plan, awaiting Product Owner approval.
- `docs/handover-phase1.md` for resuming without the session context.

### Changed — GitHub ownership

- Remote GitHub operations (push, pull, fetch, issues, pull requests, releases, credentials) are now
  reserved for the Product Owner. Agents work locally only (`AGENTS.md` §8).
- The former blocker B-01 is reclassified as a Product Owner responsibility and removed from the
  development blockers.

### Added — Phase 1 (firmware core and animated Buddy)

- `firmware/`: PlatformIO project pinned to `espressif32@6.5.0` and LovyanGFX 1.2.21, with the
  verified pin map, a 220 × 220 8-bit canvas and USB CDC on boot.
- Procedural `BuddyFace` covering all twelve states, with shared eye geometry, text labels, ring and
  particle motion, and no stored image sequences.
- Non-blocking exclusive `TouchManager` gesture machine (short, double, long, very long).
- Six screens in `ScreenManager`, including the conditional context gauge and the MCP radar.
- `StateManager` with separate connection and execution state and terminal-state expiry.
- `PreferencesManager` in NVS and a clearly labelled `MockScenario` bench driver.
- Phase 1 build verified: 349 154 B flash (26.6 %), 16 316 B static RAM (5.0 %), clean rebuild in
  17.59 s with no warnings from Buddy sources.

### Added — Phase 0 (technical audit and initialization)

- Repository documentation scaffold: README, AGENTS, CONTRIBUTING, SECURITY, changelog, editor and
  attribute configuration.
- `docs/requirements.md`, `docs/architecture.md`, `docs/ui-design.md`, `docs/security.md`,
  `docs/roadmap.md`, `docs/installation.md`, `docs/troubleshooting.md`.
- `docs/hardware-audit.md`: verified GPIO map, display configuration and toolchain from the
  pre-existing reference firmware, plus identified electrical and coexistence risks.
- `docs/opencode-api-audit.md`: OpenCode 2.4.1 plugin/event/API audit with the observability matrix
  and documented limitations.
- `protocol/protocol-v1.md` and draft JSON Schema for the USB NDJSON protocol (design only, no
  implementation).
- Phase issue definitions and reproducible GitHub issue creation script.
- `docs/phase-0-report.md` with findings classified as VERIFIED / ASSUMPTION / NOT VERIFIED /
  BLOCKER.

### Changed — Phase 0 second verification pass

- `docs/opencode-api-audit.md`: added payload-level facts for the eleven highest-value v2 events, the
  privacy consequence, the re-verification evidence, and limitation L10 (`mcp.status.changed` carries
  no status).
- `docs/architecture.md`: terminal states are now session-scoped notifications with a bounded TTL, so
  a stale failure cannot mask live activity forever.
- `docs/security.md`: added `notifications` to the allowlist and stated the provenance of `versions`
  and `diagnostic.code`.
- `docs/ui-design.md`: corrected the page-indicator count to six; removed the unmeasurable USB speed
  class and the unsourced bridge uptime row; documented version sources.
- `protocol/protocol-v1.md`, `protocol/schemas/protocol-v1.schema.json`, `protocol/examples/state.json`:
  optional `versions` and `diagnostic` in the `state` snapshot, with a corrected size budget.
- `docs/phase-0-report.md`: current Git/remote facts, second-pass evidence, findings V-12–V-18,
  assumptions A-07–A-08, and §14 listing the five design defects found and resolved.

### Not yet implemented

- Firmware, bridge, plugin, simulator: intentionally untouched in Phase 0.
