# Multi-session — test evidence (2026-11-29)

Environment: Ubuntu development host (VMware), branch `feature/multi-session-dashboard`, continued
on `feature/multi-session-validation`, on top of `024c7ad`. The automated suite in §1–§7 opened no
serial port and flashed nothing; the separate hardware campaign in §8 did, under explicit
authorization. No GitHub operation. Classification: **VERIFIED** = produced in this session;
**NOT VERIFIED** = no measurement.

## 1. Quality gate

Command: `./scripts/qa.sh --coverage --firmware` → `exit=0`

| Gate | Result |
| --- | --- |
| TypeScript typecheck | PASS |
| ESLint (bridge, tests) | PASS (one unused import found and removed) |
| Bridge tests | 171 tests, 169 pass, 0 fail, 2 skipped |
| Bridge coverage | 95.25 % lines, 87.04 % branches, 85.06 % functions |
| Plugin tests | 30 / 30 PASS |
| Script tests | 15 / 15 PASS |
| Protocol validation | PASS (14 valid, 16 invalid vectors) |
| Firmware host tests | PASS (protocol, localization, gestures, TX, fuzz 10 000 cases, numbers) |
| Preview build + tick tables | PASS |
| Preview tests | 12 / 12 PASS |
| Firmware release build | PASS — RAM 22 828 B, flash 384 614 B |

## 2. New tests (VERIFIED)

| Suite | Cases |
| --- | --- |
| `bridge/test/focus.test.ts` | 11: priority ladder, anti-oscillation hold, permission bypass, terminal hand-off, alias tie-break, manual pin, interaction override + restore, vanished pin fallback, detached exclusion, triple cycle, single-session no-op, reset |
| `bridge/test/sessions.test.ts` | 12: window centring, four-row bound, per-row token mask, cumulative total, partial flag, unknown total omitted, detached row, manual index in/out of window, override flag, empty registry, 2048-byte bound with maximum values, policy/projection agreement |
| `bridge/test/multisession.test.ts` | 9: capability gating, one bulk frame per tick, legacy firmware receives nothing, aliases/model/tokens/focus, triple → MANUAL, very_long → AUTO, triple ignored without capability, manual fallback on close, detached visibility, 64 sessions bounded, no retransmission on heartbeat |
| `firmware/test/host/test_touch.cpp` | 5 gestures incl. triple, double delay, long-third exclusivity, post-triple single, double without third |
| `firmware/test/host/test_protocol.cpp` | 19 new assertions: valid window, empty window, 7 rejects (order, S65, focus range, token bit, rows > total, tp without tt, unknown field), triple encoding, hello capability |
| `tools/ui-preview/test_preview.py` | 4 new: 14 session variants on the safe disc and pairwise distinct, FR/DE, Buddy indicator, historical screens unchanged without a board |
| `protocol/test-vectors/messages.json` | `sessions`, `interaction_triple` valid; `sessions_alias_order` (E_BOUNDS), `sessions_unknown_field` (E_PARSE) |

Two tests were updated, none deleted: the IPC detach semantics (`session.closed` → `session.detached`
on peer loss, same ownership assertions) and the touch timing (double is now reported after the
240 ms triple window). The per-peer eviction and terminal-notification tests are unchanged.

## 3. Firmware image (VERIFIED build, NOT flashed)

| Item | Value |
| --- | --- |
| Command | `../.venv/bin/pio run -e supermini` (from `firmware/`) |
| `firmware.bin` | 419 696 B |
| SHA-256 | `e7149e622e92dd6fc19c39af72bc6c8b868c34d6381fddb818da3129a0d9fcac` |
| PlatformIO flash | 384 614 B of 1 310 720 B (29.3 %) |
| Static RAM | 22 828 B of 327 680 B (7.0 %) |
| Archive | `.backups/phase6-multisession-2026-11-29/` (bin + SHA256SUMS + README) |
| Rebuild | The QA rebuild produced a byte-identical image (same SHA). |

Differences with RC1:

| | RC1 (frozen) | Multi-session |
| --- | --- | --- |
| `firmware.bin` | 413 344 B | 419 696 B (+6 352) |
| Flash usage | 378 782 B | 384 614 B (+5 832) |
| Static RAM | 22 620 B | 22 828 B (+208) |
| SHA-256 | `dd7d1d57…` | `e7149e62…` |

RC1 verification after the work: `sha256sum .backups/phase5-rc-2026-11-27/firmware-rc-dd7d1d57.bin`
→ `dd7d1d5727ae1e36e0a799fe248ea42f66d831593e5f0a5538b2196b287cce63`, unchanged. No RC1 file was
replaced. Nothing was flashed.

## 4. Graphics (VERIFIED host renders)

`python3 preview.py --sheets` from `tools/ui-preview` produced
`docs/design/previews/multi-session/`:

| Sheet | Cases |
| --- | --- |
| `list.png` | none, one, two, three, five, ten |
| `focus.png` | AUTO, MANUAL, permission override, question override |
| `edge.png` | detached, 20-char model, 2^32 tokens, unknown data |
| `languages.png` | EN, FR, DE |
| `quiet.png` | QUIET AUTO and MANUAL |
| `buddy.png` | Buddy indicator AUTO and MANUAL |

Pixel comparison of the six historical sheets before/after: **only 6 pixel rows changed**, at the
pagination dot row of each sheet row (7 dots instead of 6). No other pixel of `screens.png`,
`screens-fr.png`, `screens-de.png`, `extremes.png`, `missing.png`, `offline.png`, `interaction.png`,
`live.png`, `mcp-12.png`, `quiet.png` or `expressions.png` differs. This is a **host render**, not a
panel measurement.

## 5. Compatibility (VERIFIED in tests)

| Case | Evidence |
| --- | --- |
| Phase 4.1 / RC1 firmware | Simulator without caps: zero `sessions` frames sent (test "a legacy firmware receives no new frame"). |
| Old bridge + new firmware | A triple sent without the capability is ignored (test); firmware only emits it after a `sessions` frame (parser flag). |
| `config.partial` | A cap-advertising simulator completes the handshake; before the fix its validator rejected a `config` without `language`/`quietMode` and no state was ever sent. |
| Frame bound | Four rows, 20-char models and `UINT32_MAX` counters encode under 2048 bytes including LF. |
| Burst separation | At most one of `state`/`sessions`/`mcp_status` per tick. |
| No heartbeat retransmission | An unchanged window is not resent across 10 ticks. |

## 6. Privacy (VERIFIED by construction and tests)

- The `sessions` wire object has no field for a session id, path, prompt, tool argument, peer id or
  client name; the schema rejects unknown fields.
- The bridge's privacy filter rebuilds each row field by field, rejects an alias outside `S01`..`S64`
  and truncates the model to 20 Latin-1 bytes.
- The plugin test suite (30 cases) still proves prompts/tool arguments never leave the plugin.

## 7. Not verified by the automated suite (§1–§7)

- **No hardware run in §1–§7**: the automated suite did not open the serial port or flash. §8 records
  the separate VMware campaign that exercised the screen, frames and gestures on the device; the
  items still open are listed in §8.5.
- The VMware USB path is not the reference environment for acceptance (Phase 5 decision); no
  acceptance USB campaign was run.
- Windows named pipes were not native-tested; this feature adds no transport code.
- The 240 ms triple window was judged on the device in §8.3: a deliberate fast triple is recognised,
  while a natural tapping speed produced `double` + `short`; the window is unchanged and remains a
  candidate adjustment.

## 8. Hardware functional validation — VMware development campaign (2026-11-29)

Authorization: application-only flash at `0x10000`, esptool 5.7.0, `--no-stub`, no `erase-flash`.
This is a **development functional validation under VMware**, not the final hardware acceptance.

### 8.1 Device and flash (VERIFIED)

| Control | Value |
| --- | --- |
| Device | ESP32-C3 QFN32 rev v0.4, 4 MB XMC, MAC `44:bd:8d:4e:27:a4` |
| Active slot | `app0` (`ota_0`) at `0x10000`, size `0x140000`, from the partition table read on the device |
| Firmware replaced | Phase 4.1 `2ff67b71…`, 411 232 B (read and hashed before writing) |
| Written image | `e7149e62…`, 419 696 B at `0x10000`, esptool internal hash verified |
| **Independent read-back** | `read-flash 0x10000 0x66770` → SHA-256 `e7149e62…` (exact match) |
| Full backup before flash | `.backups/phase6-multisession-2026-11-29/full-before-flash.bin`, 4 194 304 B, `27c15969…`, 64 KiB re-read and compared |
| RC1 | `dd7d1d57…`, unchanged |

### 8.2 Handshake and frames (VERIFIED)

- `hello fw=0.2.0 boot=1 caps=config.partial,state.opencodeVersion,sessions.list` → capability negotiated.
- `handshake acknowledged ready+config` (both ACKs required).
- `sessions` frames of **227–229 B**, each ACKed; `state` 589–590 B, ACKed; heartbeats every 2 s,
  zero `ack timeout` after recovery.
- Transient at cold start: three handshake retries and one device `E_PARSE` over ~30 s, then recovery
  on the next reconnect. Same class as the documented CDC behaviour; **no root cause claimed** and no
  USB campaign was run.

### 8.3 Gestures (VERIFIED)

| Gesture | Evidence |
| --- | --- |
| Short | screens 1→6 by successive taps; seventh screen reached |
| Double | several events, screen 0 |
| Triple | 10 events, e.g. 21:36:45.9, 21:36:48.5, 21:36:50.5, 21:42:34.5, 21:48:50.8 … |
| Long | 5 events, e.g. 21:37:10.1, 21:42:43.0, 21:42:49.1, 21:45:29.3, 21:45:32.1 |
| Very long | **not tested**: it resets device preferences; it needs preserved values and explicit approval |
| Parasitic double on triple | **none**: no `double` between the consecutive triples at 21:36:45.9 / 48.5 / 50.5 |

Observed usability limit (not a code change): at a natural tapping speed the 240 ms window is too
short — the first attempts produced `double` + `short`. With a deliberate fast triple (third press
inside ~200 ms of the second release) every attempt was recognised. The window was **not** changed;
it is a candidate adjustment before final acceptance.

### 8.4 AUTO / MANUAL / focus (VERIFIED)

Two sessions tracked from one OpenCode server (`total=2`, `clients=1`), tokens differentiated:

| Time | Triple | Mode after | Focus | Focus tokens (`state` log) |
| --- | --- | --- | --- | --- |
| 21:48:50 | ✓ | manual | S01 | 67 039 701 / 98 595 |
| 21:48:52 | ✓ | manual | S02 | 118 373 / 589 |
| 21:48:58 | ✓ | **auto** | S02 | 118 373 / 589 |
| 21:49:05 | ✓ | manual | S01 | 67 039 701 / 98 595 |
| 21:49:08 | ✓ | manual | S02 | 118 373 / 589 |
| 21:49:10 | ✓ | **auto** | S02 | 118 373 / 589 |

The dashboard metrics follow the selected session (tokens and tool counters change with the focus),
the cycle returns to AUTO after the last session, and no session is duplicated (`total` stays 2).

### 8.5 Not yet verified in this campaign

- **Two IPC peers**: `clients=1` throughout; the two sessions were served by a single OpenCode
  server. A second server in `/tmp/opencode/session-b` was prepared; a real `clients=2` run is open.
- Permission and question priority over a manual pin; fallback to AUTO after a session closes;
  the three languages and QUIET **on the device**; auto-return. The EN/FR/DE and QUIET renders are
  covered on the host only.
- No soak, no endurance, no cold-boot campaign, no reflashing campaign. Final hardware acceptance
  stays on a native physical host (Phase 6 rules).
