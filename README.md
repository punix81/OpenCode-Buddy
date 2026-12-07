# OpenCode Buddy

A physical desktop companion for [OpenCode](https://opencode.ai) v2.

![Illustrated banner for OpenCode Buddy](docs/images/opencode-buddy-banner.png)

*Promotional illustration.*

## What it is

OpenCode Buddy shows, in real time, what your AI coding agent is doing: thinking, calling tools,
waiting for a permission, failing, compacting its context, or finishing successfully. It combines an
animated virtual companion with a compact developer dashboard on a 1.28" round display, driven by an
ESP32-C3 over USB.

It is a display and a request surface. It never approves a permission for you, never sends prompts,
responses, tool arguments, file contents or paths anywhere, and it has no Wi-Fi, no Bluetooth and no
telemetry. The device only ever receives normalized state and counters.

## Current status (2026-12-06)

**[Pilot Edition 0.3.0 is available as a prerelease](https://github.com/punix81/OpenCode-Buddy/releases/tag/v0.3.0).** Both Ubuntu/Linux x64 and Windows x64 are in scope.

- **Ubuntu/Linux x64:** the host package was tested in an isolated installation.
- **Windows x64:** a natively built package was installed on one physical Windows PC. The owner
  confirmed LIVE operation with an existing Buddy after starting the bridge manually. This is a
  smoke test, not full native validation. Autostart, rollback, and the antivirus alert on the unsigned
  Windows helper still need follow-up before distribution.

The blank-board provisioning kit remains **blocked for handover** (see [known limits](#known-limits)).
No new board has been flashed. The author's daily device runs the validated multi-session
application; the frozen RC1 `dd7d1d57…` remains preserved and is not used by the pilot.

Read [the Phase 7 report](docs/phase-7-report.md), [the Phase 7.1 report](docs/phase-7-1-report.md),
[the pilot distribution guide](docs/pilot/), [the release notes](docs/pilot/release-notes-0.3.0.md) and
[known gaps](docs/pilot/distribution-gaps.md) for the full status, evidence and approval points.
Remote publication of this repository and its artifacts is handled by the Product Owner.

## At a glance

![Illustration of OpenCode Buddy beside a desktop workstation](docs/images/opencode-buddy-desk.png)

*Illustrative desk setup, not a product photograph or evidence of hardware validation.*

## Main features

- **Seven dashboards** — Buddy, Session, Tokens, Tools, MCP Radar, System and **SESSIONS** (multi-session
  list with stable `S01`..`S64` aliases, focus row, AUTO/MANUAL mode and a cumulative total).
- **Twelve companion states** — idle, thinking, generating, working, permission_required,
  user_input_required, retrying, compacting, success, error, interrupted, offline.
- **Five gestures** on the single touch pad — short tap, double tap, long press, very long press and
  triple tap (session cycle, AUTO → MANUAL, emitted only when the bridge sends a `sessions` frame).
- **Three languages** — every fixed label ships in English, French and German; the language can be
  overridden without a reboot and is persisted on the device.
- **Multi-session** — every connected OpenCode client reports sessions to the bridge; the focus
  policy (priority ladder with an anti-oscillation hold) and the MANUAL pin are deterministic, and a
  pending permission or question always outranks normal execution.
- **Privacy by design** — allowlist filtering twice (plugin → bridge, bridge → device), default-deny
  unknown fields, no prompts or content on the wire, no network service on the device.
- **Local firmware rendering** — animations and dashboards render on-device; no image frames are
  transmitted.

## Pilot Edition 0.3.0

The 0.3.0 Pilot Edition packages the working Buddy for a small number of colleagues:

- Linux x64 and Windows x64 portable host archives with installer, doctor, optional user
  autostart/systemd unit, upgrade, rollback and clean uninstall.
- A blank-board ESP32-C3 provisioning kit (bootloader, partition table, OTA selector, application,
  manifest and a safe provisioning CLI) that never touches NVS or a personal full dump.
- QUICKSTART in English, French and German, a printable trilingual gesture card and a per-board
  manufacturing checklist.

Quick starts: [English](docs/pilot/quickstart-en.md) · [Français](docs/pilot/quickstart-fr.md) ·
[Deutsch](docs/pilot/quickstart-de.md)

**Read this before installing.** Download the Ubuntu/Linux x64 or Windows x64 host package from the
[0.3.0 pilot release](https://github.com/punix81/OpenCode-Buddy/releases/tag/v0.3.0). GitHub's automatic
“Source code” ZIP is not a Windows installer.

If you already have a Windows pilot package, extract it into a fresh folder. Find the directory
containing both `install.mjs` and `windows/install.ps1`: it is the extraction root in a native
build and may be a named subfolder in a cross-build. Preview the installation before applying it.
Start the bridge manually for the initial LIVE test; Windows autostart is optional.

The provisioning kit is internal and **blocked for handover** pending a Product Owner decision.
The [enclosure STL files](hardware/enclosure/README.md) are available separately. See [known gaps](docs/pilot/distribution-gaps.md) and
[the release notes](docs/pilot/release-notes-0.3.0.md).

## Starting from source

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

## Hardware

| Part | Details |
| --- | --- |
| MCU | ESP32-C3 Super Mini (RISC-V, native USB) |
| Display | GC9A01 circular IPS, 1.28", 240 × 240 px, SPI |
| Input | TTP223 capacitive touch sensor (single pad) |
| Link | USB-C data cable, USB CDC serial |

Wiring is identical to the pre-existing `Codex-Quota-Mini` reference build and is documented, with
its source evidence, in [hardware/wiring.md](hardware/wiring.md).

### Printed enclosure

The red and gold enclosure is available as six STL files. See the [enclosure guide](hardware/enclosure/README.md) for the files and fit notes.

![Red and gold OpenCode Buddy enclosure, with the round screen showing Thinking](hardware/enclosure/opencode-buddy-red-gold.png)

*Studio retouch based on a photo of the assembled Buddy.*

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
| `docs/` | Requirements, architecture, audits, reports, Phase 6 plan | Phase 0 → 7 |
| `protocol/` | NDJSON protocol v1 specification, schema, examples, vectors | Ratified |
| `firmware/` | ESP32-C3 firmware (PlatformIO, Arduino, C++), seven screens, EN/FR/DE | Experimental multi-session image |
| `bridge/` | TypeScript/Node.js local bridge, mock adapter and simulator CLI | 0.3.0 |
| `plugin/` | OpenCode v2 server plugin | 0.1.1 |
| `simulator/` | Hardware-free device simulator (implemented in `bridge/`) | Phase 2 |
| `hardware/` | Wiring, bill of materials, enclosure notes | Phase 0 |
| `scripts/` | Reproducible maintenance, install, packaging and audit scripts | Phase 5 → 7 |
| `provisioning/` | Internal provisioning manifest (kit blocked for handover) | Internal |
| `release/` | Local build output; published packages are listed on GitHub Releases | Local only |

## Documentation

- [Requirements](docs/requirements.md) · [Architecture and decisions](docs/architecture.md) ·
  [UI and interaction design](docs/ui-design.md) · [Dashboard metrics](docs/dashboard-metrics.md)
- [Multi-session design](docs/design/multi-session-dashboard.md) ·
  [Multi-session implementation](docs/multi-session-implementation.md) ·
  [Multi-session audit](docs/audit-multi-session-2026-12-02.md)
- [Localization](docs/localization.md) · [Device preferences](docs/device-preferences.md) ·
  [Security and privacy](docs/security.md) · [Hardware audit](docs/hardware-audit.md) ·
  [OpenCode v2 API audit](docs/opencode-api-audit.md)
- [Protocol v1 (ratified)](protocol/protocol-v1.md) ·
  [Ratification review](protocol/ratification-v1.md)
- [Bridge guide](bridge/README.md) · [Simulator guide](simulator/README.md) ·
  [Roadmap](docs/roadmap.md) · [Installation](docs/installation.md) ·
  [Configuration](docs/configuration.md) · [Troubleshooting](docs/troubleshooting.md) ·
  [Firmware management](docs/firmware-management.md)
- [Pilot distribution guide](docs/pilot/) · [Quick start EN](docs/pilot/quickstart-en.md) ·
  [Quick start FR](docs/pilot/quickstart-fr.md) · [Quick start DE](docs/pilot/quickstart-de.md) ·
  [Release notes 0.3.0](docs/pilot/release-notes-0.3.0.md) ·
  [Known distribution gaps](docs/pilot/distribution-gaps.md)
- [Phase 5 report](docs/phase-5-report.md) · [Phase 5 handover](docs/handover-phase5.md) ·
  [Phase 6 architecture](docs/phase-6-architecture.md) · [Phase 6 plan](docs/phase-6-plan.md) ·
  [Phase 6 report](docs/phase-6-report.md) · [Phase 7 report](docs/phase-7-report.md) ·
  [Phase 7.1 report](docs/phase-7-1-report.md)
- Historical phase reports remain in [docs/](docs/) (Phase 0 → 6); evidence is preserved verbatim.

## Known limits

- **Full Windows native validation is pending.** Installation and LIVE operation passed a manual
  smoke test on one physical Windows PC. Autostart, rollback, and the remaining checks in the
  [Windows validation checklist](docs/pilot/windows-native-validation.md) are still open.
- **Provisioning has not been exercised on new hardware.** No new board has been flashed; each flash
  requires explicit per-board approval. The internal provisioning kit is **blocked for handover**
  because the validated firmware binary embeds build paths containing the operator's home directory
  (see [firmware privacy](docs/pilot/firmware-privacy.md)).
- **Enclosure format:** STL meshes are available for the reference build. STEP and 3MF source files
  and fit checks for alternate modules are not included.
- **USB hardware acceptance is open.** Cold boots, USB reconnections, soak, endurance and the
  six-screen panel measurements remain Phase 6 gates on a native physical host. The USB
  handshake/RX behaviour is **not** declared resolved; the VMware environment is not the reference.
- **Unsigned archives.** SmartScreen/Defender warnings must be documented, never bypassed.
- **Historical evidence is preserved**, including the original Phase 4 failure report and the
  Phase 5 artefacts; nothing has been deleted or rewritten.
- The local `release/` directory is build output. Download the published pilot archives from
  [GitHub Releases](https://github.com/punix81/OpenCode-Buddy/releases/tag/v0.3.0).

## Contributing

Read [AGENTS.md](AGENTS.md) (engineering rules and hard constraints) and
[CONTRIBUTING.md](CONTRIBUTING.md) before opening a change.

## License

See [LICENSE](LICENSE). The file is inherited from the initial commit (MIT); the final licensing
decision is pending explicit owner approval and has not been changed by this phase.
