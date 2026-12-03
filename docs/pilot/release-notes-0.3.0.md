# Release notes — OpenCode Buddy 0.3.0 Pilot Edition

Date: 2026-12-03. Status: **pilot distribution prepared; hardware provisioning and native Windows
validation are pending explicit approval.**

This release packages the working Buddy for three additional colleagues. It adds **no device feature,
no UI change and no firmware change**. The firmware shipped with the pilot kit is the previously
validated multi-session image; the host distribution is 0.3.0.

## Components

| Component | Version | Identity |
| --- | --- | --- |
| Host distribution | **0.3.0** | Linux x64 and Windows x64 portable archives |
| Bridge | 0.3.0 | compiled JavaScript, runtime `serialport` 13.0.0 |
| OpenCode plugin | **0.1.1** | unchanged |
| Firmware | **0.2.0** | `sha256 e7149e622e92dd6fc19c39af72bc6c8b868c34d6381fddb818da3129a0d9fcac`, 419 696 B |
| Protocol | 1 | additive multi-session extension already validated |
| Frozen RC1 firmware | 0.2.0 | `dd7d1d57…`, preserved and **not** used by the pilot kit |
| Phase 4.1 rollback | — | `2ff67b71…`, preserved |

## What is new for the pilot

- **Blank-board provisioning kit** (`opencode-buddy-provisioning-kit-0.3.0`): bootloader at `0x0`,
  partition table at `0x8000`, OTA selector at `0xe000`, application at `0x10000`, with a manifest of
  offsets, sizes and SHA-256. NVS and the unused partitions are never written.
- **Secure provisioning CLI**: read-only registration, explicit per-board confirmation, chip/flash
  compatibility check, blank-region check, write, independent read-back and a per-board record.
  It refuses to flash without the board id, manifest digest and registered MAC.
- **Linux portable archive**: user-scope install, project or global plugin entry, optional
  systemd user unit, runtime doctor, upgrade with a retained previous app, rollback and clean
  uninstall.
- **Windows portable archive**: the same app tree, PowerShell install/uninstall/rollback/doctor
  wrappers, named-pipe support, USB detection, Node.js prerequisite check and optional per-user
  autostart. The named-pipe host is compiled on first install with the in-box .NET Framework
  compiler.
- **Read-only doctor** in the bridge: Node, configuration, OpenCode CLI, IPC runtime/lock, Espressif
  USB enumeration and Linux serial permissions. It never opens the port or writes a file.
- **Distribution documentation**: QUICKSTART in English, French and German; a printable trilingual
  gesture card; a per-board manufacturing checklist; this release note; license texts and SBOM.
- **Release hygiene**: a `SHA256SUMS` file for each archive and the package tree, a privacy audit and
  isolated-directory installer tests.

## What did not change

- No firmware source change, no rebuild of the preserved image and no flash.
- No change to the seven screens, the five gestures, AUTO/MANUAL focus, rendering, protocol or privacy
  filters.
- No new runtime dependency. The only runtime dependency remains `serialport` 13.0.0 (MIT).
- The user's existing Buddy, its LIVE bridge, RC1 and the historical backups are untouched.

## Compatibility

- OpenCode v2. The plugin is verified with 2.4.1; the Phase 6 Windows baseline used 2.4.2.
- Node.js **22 or newer** on the user computer. Node.js is not bundled.
- Linux x64 (Ubuntu/Debian first) and Windows 10/11 x64.
- USB vendor/product `303a:1001`; native USB CDC, no Wi-Fi or Bluetooth.
- Devices provisioned with the pilot kit boot the 0.2.0 application and use protocol v1.

## Installation summary

1. Verify the archive SHA-256.
2. Windows: `windows\install.ps1 -PluginProject <project>`, review, then add `-Apply`.
   Linux: `linux/install.sh --plugin-project <project>`, review, then add `--apply`.
3. Start the bridge with the installed launcher, or enable the optional user service/autostart.
4. Run the doctor if the panel stays OFFLINE.
5. Update with the same prefix; roll back with `--rollback --apply` / `rollback.ps1 -Apply`;
   uninstall with `uninstall.sh --apply` / `uninstall.ps1 -Apply`.

## Known limitations

- **Windows native validation is pending.** The 0.3.0 Windows archive was cross-built from Linux
  x64; it is labelled `nativeValidation: false` in `BUILD-INFO.json`. The named-pipe host is compiled
  on first install. Do not claim Windows support until a native install, named-pipe test and USB
  enumeration have been recorded.
- **Provisioning has not been exercised on new hardware.** The kit and dry-run are verified from the
  real artifacts; no new board was flashed in this phase. A flash requires explicit approval per
  board.
- **Provisioning kit privacy finding.** The preserved validated `firmware.bin` embeds Arduino core
  source paths containing the build operator's home directory. The host packages are clean. The kit
  must not be handed over or flashed until the Product Owner accepts this closed-pilot risk or
  authorizes a path-clean rebuild and validation. See `distribution-gaps.md` section 8.
- **No enclosure STL exists.** The repository has only `hardware/enclosure/README.md`; there is no
  printable model to distribute. This is recorded as a distribution gap, not silently omitted.
- The firmware is the validated **experimental multi-session** image, not the frozen RC1. RC1 remains
  preserved but is not used for the pilot. There is no claim that the USB handshake/RX blocker is
  resolved.
- The archives are unsigned. SmartScreen/Defender warnings must be documented, never bypassed.
- Cold boots, soak, endurance, six-screen panel measurements and performance remain Phase 6 gates on
  a native physical host. The pilot manufacturing checklist is a short functional check, not that
  acceptance.

## Privacy and licensing

- The host package contains no personal token, API key, model, MCP configuration, path, OpenCode data
  or flash backup. Each colleague installs their own configuration.
- The device receives only normalized state, counters and aliases; no prompts, responses, tool
  arguments, shell commands, file contents, paths, session IDs or request IDs.
- No telemetry, remote execution, automatic permission approval or network service.
- Project license: MIT. Third-party notices, license texts and the CycloneDX SBOM are in each archive
  (`THIRD_PARTY_NOTICES.md`, `THIRD_PARTY_LICENSES/`, `sbom.cdx.json`). The firmware links the
  Arduino core (LGPL-2.1), ESP-IDF (Apache-2.0), LovyanGFX (BSD-2) and ArduinoJson (MIT).

## Artifacts

Produced under `release/`:

- `opencode-buddy-0.3.0-linux-x64.tar.gz` and `.sha256`
- `opencode-buddy-0.3.0-win32-x64.zip` and `.sha256`
- `opencode-buddy-provisioning-kit-0.3.0.tar.gz` / `.zip` and `.sha256` (blocked for handover;
  see the privacy finding above)
- `pilot-docs-0.3.0.tar.gz` and `.sha256`
- `SHA256SUMS` covering the release directory

Firmware binaries are only inside the provisioning kit. The host packages do not include or flash
firmware.

## Upgrade and rollback

- Upgrading keeps the previous app under the installation prefix and records it in `install.json`.
- `--rollback --apply` (Linux) or `rollback.ps1 -Apply` (Windows) swaps the app back and keeps the
  replaced version as the new rollback target. It does not touch the plugin entry, startup
  definition, unit or settings.
- Uninstalling removes only the owned app, previous copy, launchers, matching plugin entry and
  unchanged startup/unit file. OpenCode, other plugins, MCP servers, user configuration and backups
  remain.

## Support

Send the doctor output and the exact distribution version (`0.3.0`). Do not send tokens,
configuration files, personal paths or device backups.
