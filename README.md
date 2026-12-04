# OpenCode Buddy

A physical desktop companion for [OpenCode](https://opencode.ai) v2.

![Illustrated banner for OpenCode Buddy](docs/images/opencode-buddy-banner.png)

*Promotional illustration.*

OpenCode Buddy shows, in real time, what your AI coding agent is doing: thinking, calling tools,
waiting for a permission, failing, compacting its context, or finishing successfully. It combines an
animated virtual companion with a compact developer dashboard on a 1.28" round display, driven by an
ESP32-C3 over USB.

> **Project status (2026-11-27): SOFTWARE ACCEPTED — HARDWARE VALIDATION DEFERRED to
> Phase 6.** RC1 `dd7d1d57…` is frozen and code-identical to the clean rebuild `f9cc72ee…`; the
> Phase 4.1 image `2ff67b71…` remains the verified device baseline. The Product Owner stopped USB
> investigations in the VMware/Ubuntu USB-redirection environment: it is **not** the reference
> environment for hardware acceptance, and **no root cause is claimed** (VMware is not confirmed as
> the cause). Cold boots, USB reconnections, soak, endurance and the six-screen hardware matrix move
> to Phase 6 on native physical Windows/Linux. Phase 6 Checkpoint A (native compatibility and
> installation) is in progress: Windows Named Pipes
> and Linux IPC behind one abstraction, deterministic ESP32 discovery, JSONC-safe plugin
> installation, user configuration, startup definitions, portable packaging and firmware manifest
> verification. Checkpoints B/C/D (native hardware acceptance) are not authorized. See
> [docs/phase-5-report.md](docs/phase-5-report.md),
> [docs/handover-phase5.md](docs/handover-phase5.md),
> [docs/phase-6-architecture.md](docs/phase-6-architecture.md) and
> [docs/phase-6-plan.md](docs/phase-6-plan.md).

## Pilot distribution (0.3.0)

The **0.3.0 Pilot Edition** packages the working Buddy for three additional colleagues:

- Linux x64 and Windows x64 portable host archives with installer, doctor, optional user
  autostart/systemd unit, upgrade, rollback and clean uninstall.
- A blank-board ESP32-C3 provisioning kit (bootloader, partition table, OTA selector, application,
  manifest and a safe provisioning CLI) that never touches NVS or a personal full dump.
- QUICKSTART in English, French and German, a printable trilingual gesture card and a per-board
  manufacturing checklist.

**Status and limits:** the host packages are clean and were exercised in isolated directories. The
Windows archive was cross-built from Linux; native Windows validation is pending. The provisioning
kit is verified and dry-run only, and **no new board was flashed**. The preserved validated firmware
binary embeds build paths with the operator's home directory; the kit is blocked for handover
pending a Product Owner decision. No enclosure STL exists. See
[docs/pilot/](docs/pilot/), [the release notes](docs/pilot/release-notes-0.3.0.md),
[known gaps](docs/pilot/distribution-gaps.md) and [the Phase 7 report](docs/phase-7-report.md).

## At a glance

![Illustration of OpenCode Buddy beside a desktop workstation](docs/images/opencode-buddy-desk.png)

*Illustrative desk setup, not a product photograph or evidence of hardware validation.*

## Why

Developers running long agent sessions switch to the terminal to check progress and to answer
permission prompts. A $10 companion on the desk removes most of that context switching, without
sending any prompt, response, tool argument or file content anywhere: the device only ever receives
normalized state and counters.

## Hardware

| Part | Details |
| --- | --- |
| MCU | ESP32-C3 Super Mini (RISC-V, native USB) |
| Display | GC9A01 circular IPS, 1.28", 240 × 240 px, SPI |
| Input | TTP223 capacitive touch sensor (single pad) |
| Link | USB-C data cable, USB CDC serial |

Wiring is identical to the pre-existing `Codex-Quota-Mini` reference build and is documented, with
its source evidence, in [hardware/wiring.md](hardware/wiring.md).

## Quick start from source

For the packaged 0.3.0 pilot and its validation limits, start with the
[pilot distribution guide](docs/pilot/). The commands below are for a source checkout.

```sh
cd bridge
npm ci
npm run live          # LIVE: real OpenCode events (default mode)
npm run mock -- --scenario all-states   # MOCK: development only
npm run diagnose      # USB device and link
npm run diagnose:opencode  # plugin, IPC, OpenCode version
node ../scripts/install-buddy-plugin.mjs   # prints the exact plugin entry
```

LIVE mode requires the OpenCode plugin to be configured (see
[docs/plugin-installation.md](docs/plugin-installation.md)); without it the device stays IDLE/OFFLINE
and never receives simulated data.

## Architecture

```text
OpenCode v2 server
   │  in-process plugin events (official @opencode/plugin)
   ▼
OpenCode Buddy plugin          normalized, allowlisted events only
   │  loopback-only IPC
   ▼
Local TypeScript bridge        state reducer, metrics, privacy filter
   │  versioned NDJSON over USB CDC
   ▼
ESP32-C3 firmware              serial, protocol, state, screens, animations
   │
   ▼
GC9A01 display  +  TTP223 gestures
```

The device renders animations locally. No image frames, prompts, code, paths or tool arguments are
transmitted. See [docs/architecture.md](docs/architecture.md).

## Repository layout

| Path | Purpose | Status |
| --- | --- | --- |
| `docs/` | Requirements, architecture, audits, reports, Phase 6 plan | Phase 0 → 6 |
| `protocol/` | NDJSON protocol v1 specification, schema, examples, vectors | Ratified |
| `firmware/` | ESP32-C3 firmware (PlatformIO, Arduino, C++), seven screens, EN/FR/DE | Phase 6 experimental |
| `bridge/` | TypeScript/Node.js local bridge, mock adapter and simulator CLI | Phase 5 |
| `plugin/` | OpenCode v2 server plugin | Phase 5 |
| `simulator/` | Hardware-free device simulator (implemented in `bridge/`) | Phase 2 |
| `hardware/` | Wiring, bill of materials, enclosure notes | Phase 0 |
| `scripts/` | Reproducible maintenance scripts | Phase 5 |

## Dashboard and preferences

The six historical screens are Buddy, Session, Tokens, Tools, MCP Radar and System. A seventh
**SESSIONS** screen lists the OpenCode sessions of every connected client (stable `S01`..`S64`
aliases), marks the focus and the automatic/manual mode, and shows per-session tokens plus the
cumulative total of every tracked session. A triple tap on the single button selects the next session
(AUTO → MANUAL); after the last session the cycle returns to AUTO. The Buddy face carries a discreet
`2/3 ACTIVE` or `MANUAL FOCUS S02` line. All fixed labels are
available in English, French and German; the language can be overridden in the local bridge
configuration without a reboot and is persisted on the device. Tokens are labelled **SESSION TOTAL**
and never presented as context occupancy (`CTX --`). The MCP radar shows at most eight details while
keeping the complete online/total counts. See [dashboard metrics](docs/dashboard-metrics.md),
[localization](docs/localization.md) and [device preferences](docs/device-preferences.md).

## Documentation

- [Requirements](docs/requirements.md)
- [Architecture and decisions](docs/architecture.md)
- [UI and interaction design](docs/ui-design.md)
- [Dashboard metrics](docs/dashboard-metrics.md)
- [Multi-session design](docs/design/multi-session-dashboard.md) ·
  [Multi-session implementation](docs/multi-session-implementation.md)
- [Localization](docs/localization.md)
- [Device preferences](docs/device-preferences.md)
- [Security and privacy](docs/security.md)
- [Hardware audit](docs/hardware-audit.md)
- [OpenCode v2 API audit](docs/opencode-api-audit.md)
- [Protocol v1 (ratified)](protocol/protocol-v1.md) · [Ratification review](protocol/ratification-v1.md)
- [Bridge guide](bridge/README.md) · [Simulator guide](simulator/README.md)
- [Roadmap](docs/roadmap.md)
- [Installation](docs/installation.md) · [Troubleshooting](docs/troubleshooting.md)
- [Phase 0 report](docs/phase-0-report.md) · [Phase 1 report](docs/phase-1-report.md) ·
  [Phase 2 report](docs/phase-2-report.md) · [Phase 3.1 report](docs/phase-3-1-report.md) ·
  [Phase 4 plan](docs/phase-4-plan.md) · [Phase 4 report](docs/phase-4-report.md)
- [Phase 5 report](docs/phase-5-report.md) · [Phase 5 handover](docs/handover-phase5.md) ·
  [Phase 5 USB diagnostics](docs/evidence/phase-5-usb-diagnostics.md) ·
  [Preserved artifacts](docs/evidence/phase-5-artifacts.md)
- [Phase 6 architecture](docs/phase-6-architecture.md) · [Phase 6 plan](docs/phase-6-plan.md) ·
  [Configuration](docs/configuration.md) ·
  [Firmware management](docs/firmware-management.md)

## Contributing

Read [AGENTS.md](AGENTS.md) (engineering rules and hard constraints) and
[CONTRIBUTING.md](CONTRIBUTING.md) before opening a change.

## License

See [LICENSE](LICENSE). The file is inherited from the initial commit (MIT); the final licensing
decision is pending explicit owner approval and has not been changed by this phase.
