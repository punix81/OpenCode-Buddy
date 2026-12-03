# Manufacturing checklist — OpenCode Buddy Pilot Edition 0.3.0

One sheet per device. Copy this page three times for `BUDDY-PILOT-01`, `-02` and `-03`.
Record only the board's own identity and results. Never copy a provisioning record, NVS image or
full flash dump from another board.

**Scope.** This is a short functional manufacturing check, not the Phase 6 hardware acceptance.
Do not run an exhaustive USB campaign under VMware, do not chase cold-boot statistics and do not
change the wiring. Cold boots, soak, endurance, six-screen measurements and performance remain
Phase 6 gates on a native physical host.

## 0. Device identity

| Field | Value |
| --- | --- |
| Board id | `BUDDY-PILOT-0__` |
| ESP32-C3 MAC | |
| Chip / flash | `ESP32-C3` / `4 MB` |
| Provisioning record | `provisioning-records/________.json` |
| Kit manifest SHA-256 | (printed by `--verify-kit`; record it) |
| Application SHA-256 | `e7149e622e92dd6fc19c39af72bc6c8b868c34d6381fddb818da3129a0d9fcac` |
| Provisioning status | `verified` / `failed` |
| Date | |
| Operator | |

Record the kit manifest digest printed by `provision-esp32.mjs`; never type it from memory. The
application SHA-256 is the preserved, validated image and must match the provisioning record.

## 1. Visual and wiring check (power off)

- [ ] Board is a new ESP32-C3 Super Mini, 4 MB flash, no prior personal firmware.
- [ ] Display is a GC9A01 1.28" 240×240 round panel; no cracks, no lifted ribbon.
- [ ] TTP223 pad is reachable through the shell; the pad is not pre-triggered.
- [ ] No short between 3V3 and GND (resistance check, power off).
- [ ] Continuity: display VCC→3V3, GND→GND, SCL→GPIO2, SDA→GPIO4, DC→GPIO1, CS→GPIO5, RST→GPIO0.
- [ ] Continuity: TTP223 VCC→3V3, GND→GND, I/O→GPIO6.
- [ ] Backlight pin connected exactly as on the reference build; no added transistor/resistor.
- [ ] No 5 V on any display or sensor pin.
- [ ] SPI wires ≤ 10 cm and routed away from the USB pair.
- [ ] USB-C connector is accessible without disassembly.
- [ ] GPIO0/GPIO2 are not externally held during reset.

Wiring reference: `hardware/wiring.md`. Do not change pins, panel parameters or add components.

## 2. Firmware verification (read-only first)

- [ ] The Product Owner has recorded the kit privacy decision (accept the closed-pilot risk or
      authorize a path-clean rebuild and validation; see `distribution-gaps.md` §8).
- [ ] The connected board is not the protected development unit; the script would print
      `PROTECTED_DEVELOPMENT_UNIT` and refuse any write.
- [ ] `node provision-esp32.mjs --kit . --verify-kit` reports `Kit is complete`.
- [ ] The provisioning dry-run prints the same application SHA-256 as this sheet.
- [ ] The authorized write recorded `status: verified` and read-back SHA-256 for all four parts.
- [ ] Bootloader `0x0`, partition table `0x8000`, OTA selector `0xe000`, application `0x10000`.
- [ ] NVS `0x9000` was not written; no personal full dump was used.
- [ ] No diagnostic firmware is installed; the image is the pilot application.
- [ ] The device reports firmware `0.2.0`, protocol major `1`.

## 3. Screen check

- [ ] Backlight on, no white screen after ~1 s.
- [ ] No dead pixels, no colour banding, no flicker at rest.
- [ ] The circular safe area is not clipped; text is inside the visible disc.
- [ ] Rotation matches the enclosure; the pager is at the bottom.
- [ ] BUDDY face is legible; eyes and expression animate.
- [ ] All seven screens render: BUDDY, SESSION, TOKENS, TOOLS, MCP RADAR, SYSTEM, SESSIONS.
- [ ] `TOKENS` shows `SESSION TOTAL`; `CTX --` when no verified context exists.
- [ ] `SYSTEM` shows USB host, bridge, OpenCode/firmware/protocol rows without clipped text.
- [ ] English, French and German labels are legible (change language with the configuration file or
      the host override; do not reflash to test).
- [ ] Quiet mode stops motion but data still updates.

## 4. Five gestures

Use two live sessions for the triple-tap test.

| # | Gesture | Expected | Pass |
| --- | --- | --- | --- |
| 1 | Short tap | Next screen; the pager advances. | [ ] |
| 2 | Double tap | Returns to BUDDY. | [ ] |
| 3 | Triple tap | Advances the session, shows SESSIONS, mode becomes MANUAL FOCUS. | [ ] |
| 4 | Long press 1.5 s | Toast LOUD/QUIET; motion stops/resumes; data keeps updating. | [ ] |
| 5 | Very long press 5 s | Toast RESET; local preferences reset; focus returns to AUTO. | [ ] |

- [ ] A single tap is never delayed into a double tap (no visible 350 ms lag).
- [ ] A long press does not also fire a short tap.
- [ ] Auto-return to BUDDY after 60 s (optional; suspended in quiet mode).
- [ ] Each touch produces exactly one interaction in the bridge log.

## 5. LIVE connection and real OpenCode data

- [ ] A USB **data** cable enumerates the device as `303a:1001`.
- [ ] The bridge starts, opens the port and completes the handshake.
- [ ] The plugin is configured for the project and OpenCode is restarted normally.
- [ ] The panel leaves OFFLINE and shows LIVE.
- [ ] A real OpenCode turn updates the state (thinking/working/tools/success).
- [ ] A real permission request appears; it is approved/denied in OpenCode, not on the Buddy.
- [ ] `TOKENS` changes with the real session; missing values stay `--`, never zero.
- [ ] `TOOLS` counts real tool calls; no arguments or paths appear.
- [ ] `MCP RADAR` shows the real aggregate; aliases are used by default.
- [ ] `SYSTEM` shows the real OpenCode and bridge versions, firmware 0.2.0 and protocol 1.
- [ ] No prompt, response, tool argument, path, token or key appears on the panel.

## 6. Multi-session selection

- [ ] Two OpenCode clients or two sessions are visible; the SESSIONS alias range is correct.
- [ ] AUTO focus follows the priority ladder; a pending permission outranks a working session.
- [ ] At equal priority, the most recently updated session is the focus (5 s hold).
- [ ] Triple tap pins the next session and shows MANUAL FOCUS.
- [ ] A permission in another session temporarily overrides the pin; resolving it returns to the pin.
- [ ] Cycling past the last session returns to AUTO.
- [ ] Closing/detaching the pinned session falls back to AUTO deterministically.
- [ ] A detached session stays visible as OFFLINE for five minutes and never counts as active.
- [ ] Very long press resets the focus to AUTO.

## 7. Disconnect and reconnect (one functional cycle)

- [ ] Unplug the USB cable; the panel shows OFFLINE/STALE, no crash, no frozen frame.
- [ ] Replug the same cable; the device re-enumerates and the bridge reopens the port.
- [ ] The bridge reconnects without an OpenCode restart; state resumes within the documented retry.
- [ ] The panel does not remain on a diagnostic or boot screen.
- [ ] No host reboot and no `opencode service restart` were required.

Do not repeat this as a soak or a USB campaign. Record one result per board.

## 8. Final acceptance

- [ ] Provisioning record stored with the board id and MAC.
- [ ] This sheet completed, signed and stored with the board.
- [ ] No personal token, API key, model, MCP configuration, path, OpenCode data or flash backup is
      present on the host or in the package handed to the colleague.
- [ ] The colleague receives the archive matching `SHA256SUMS`, the quick start in their language and
      the gesture card.
- [ ] The device is labelled `BUDDY-PILOT-0__`; the label does not cover the display or the USB port.
- [ ] Firmware version and distribution version are recorded: firmware `0.2.0` (`e7149e62…`),
      distribution `0.3.0`.

| Result | Value |
| --- | --- |
| Final status | PASS / FAIL |
| Failures and actions | |
| Operator signature / date | |
| Product Owner approval | |

A failed board is not shipped. Re-run only the failed step after fixing the cause; never erase NVS,
never clone another board's flash and never install a diagnostic image to "make it pass".
