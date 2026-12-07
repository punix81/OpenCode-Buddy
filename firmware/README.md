# Firmware — ESP32-C3

The firmware renders the Buddy interface and implements the NDJSON v1 link. The bridge maps
OpenCode events to the normalized states that the firmware displays.

## Hardware

The wiring and panel configuration are identical to the working `Codex-Quota-Mini` reference build
and are verified in [`../docs/hardware-audit.md`](../docs/hardware-audit.md) §1.

| Signal | GPIO |
| --- | --- |
| SPI SCLK | 2 |
| SPI MOSI | 4 |
| SPI MISO | not connected |
| Display DC | 1 |
| Display CS | 5 |
| Display RST | 0 |
| TTP223 output | 6 (active HIGH, internal pulldown) |

Panel configuration uses `Panel_GC9A01`, `SPI2_HOST`, 27 MHz, inverted colours and BGR order.
`kDisplayRotation` in `Config.h` defaults to **0**.
Toolchain: PlatformIO, `espressif32@6.5.0`, `esp32-c3-devkitm-1`, Arduino, C++17, USB CDC on boot.
Libraries: LovyanGFX 1.2.21, ArduinoJson 7.4.3.

## Components

| Component | Responsibility |
| --- | --- |
| `DisplayManager` | Panel init, the single 220 × 220 8-bit canvas and partial transfers. |
| `ScreenManager` | Seven screens, layout, auto-return, quiet-mode behaviour. |
| `BuddyFace` | Procedural eyes, mouth, ring, particles and badges for all 12 states. |
| `AnimationEngine` | Time-derived blink, pulse and frame scheduling. |
| `StateManager` | Normalized state, metrics, link states, terminal-state expiry, mock source flag. |
| `TouchManager` | Debounced, exclusive gesture recognition. |
| `PreferencesManager` | NVS persistence: quiet mode, last screen, language slot. |
| `SerialManager` | Bounded, non-blocking USB CDC line framing (2048 bytes including newline). |
| `ProtocolParser` | NDJSON v1 validation, atomic state application, encoders, sequence/ACK/resync. |

`ProtocolParser` has no Arduino dependency, so it is covered by host tests using the same JSON
vectors as the TypeScript side.

## Protocol behaviour

- The device sends `hello` (seq 1) on boot, and re-announces every 3 s while no bridge session is
  established — opening the port does not reliably reset the board. It also sends `heartbeat` every
  2 s, `ack` for applied snapshots, `interaction` on gestures, `resync` on gaps and `error` on invalid
  input.
- Writes never block: a frame that does not fit the USB TX buffer is dropped and counted. Every message
  is either retried (hello, heartbeat), coalesced (ack) or superseded (state, mcp_status).
- Reads never lose bytes: the USB CDC RX queue is enlarged to 1024 bytes in `setup()` (the value the
  reference firmware uses), because the core default (256 B) overflows while a full-screen render
  blocks the loop. 4096 was tried on one unit and left it unable to receive; 1024 works.
- It accepts `ready`, `config`, `state`, `mcp_status`, `heartbeat`, `ack` and `error`.
- A message is validated into a temporary structure and applied only if every field is valid; an
  invalid message never corrupts the previous state.
- USB link, bridge link and OpenCode state are separate. The device derives USB locally, the bridge
  reports its own link and OpenCode availability, and `unknown` is never rendered as `0`.
- `connection.usb` and `versions.fw` never come from the bridge.
- The firmware version is `0.2.1`; the protocol major is `1`.

## Rendering strategy

One 220 × 220 8-bit canvas (48 400 bytes) covers the visible disc. After rendering, the firmware
compares eight-row bands with the last frame sent to the panel. A single clipped `pushSprite`
transfers the span from the first changed band to the last. Identical frames skip the transfer.

On the Buddy screen, the pupils and the three activity marks in **Thinking** and **Working** share a
360 ms step driven by the ESP32 clock. The loop continues between bridge updates and keeps its phase
across repeated snapshots and the transition from Thinking to Working. State changes repaint on
the next pass through the main loop. Quiet mode keeps the face still, and other screens follow
their own rendering cadence. Every state has a text label.

## Build

```sh
uv venv .venv
uv pip install --system-certs --python .venv/bin/python platformio
PLATFORMIO_SETTING_ENABLE_TELEMETRY=false .venv/bin/pio run -d firmware
```

`firmware/platformio.ini` is the reproducible definition. On a machine where the PlatformIO registry
is unreachable, the git-ignored `firmware/platformio.local.ini` links the cached LovyanGFX and
ArduinoJson copies.

## Tests

```sh
# Host tests, including animation and the shared protocol vectors
firmware/test/host/run.sh
```

The host suite covers the shared protocol vectors and parser bounds. The animation test advances
the clock through three minutes in Thinking and three minutes in Working, checks the return to Idle
and verifies which row bands need a transfer. The
[mock preview suite](../tools/ui-preview/README.md) checks the rendered pixels on the host.

## Bench instrumentation

`BUDDY_DIAGNOSTICS` and `BUDDY_BENCH_COMMANDS` are **off** in the Phase 2 release build, because
free-form serial diagnostics would collide with NDJSON. A separate diagnostic build can enable them
for memory/FPS measurement; it must not be used with the bridge.

## Historical Phase 2 verification

- Build: **372 250 B flash (28.4 %)**, **20 420 B static RAM (6.2 %)**, image 406 576 B,
  SHA-256 `76e85421…1c0f470c`; clean build with no warnings from Buddy sources.
- Host parser tests: **PASS** (includes a re-announcement/reset-session case).
- Hardware: **VERIFIED for the link** — the image was flashed (verified by esptool), the handshake,
  ACKs, heartbeats and all mock scenarios ran with no protocol error. See
  `docs/evidence/phase-2-hardware-validation.md`.
- Phase 1 runtime baseline for comparison: 25 FPS active, render average 31.9 ms, heap 252 088 B.

## What this firmware deliberately does not do

- It does not read OpenCode events; the bridge normalizes them.
- It cannot approve permissions, run commands or modify files.
- It does not enable Wi-Fi, Bluetooth or OTA.
- It does not display raw prompts, responses, code, paths or tool arguments.
