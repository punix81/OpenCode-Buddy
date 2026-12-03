# Installation

Date: 2026-12-03. **Pilot Edition 0.3.0.** See the user guides in
[docs/pilot/quickstart-en.md](pilot/quickstart-en.md), [FR](pilot/quickstart-fr.md) and
[DE](pilot/quickstart-de.md) for the colleague-facing procedure. This document is the engineering
reference.

> The host packages are prepared and tested in isolated directories. Windows native validation of
> the 0.3.0 archive is pending; it was cross-built from Linux. The provisioning kit is verified and
> dry-run only; **no new board was flashed**. Cold boots, USB reconnections, soak, endurance,
> six-screen and performance validation remain Phase 6 gates on a native physical host.

## 1. Prerequisites

| Item | Requirement |
| --- | --- |
| Node.js | 22 or newer on the user computer (runtime, not a compiler) |
| OpenCode | v2; plugin verified with 2.4.1 and 2.4.2 on the earlier Windows baseline |
| Device | ESP32-C3 with a compatible Buddy firmware and the documented wiring |
| OS | Linux x64 or native Windows 10/11 x64; no VMware USB passthrough |
| Firmware | validated multi-session `e7149e62…` (0.2.0); the pilot kit provisions a blank board |
| Rights | a normal user account; no administrator/root rights |

No telemetry or network service is installed. Node.js is not bundled; the installers detect it and
refuse to continue silently without a supported version.

## 2. Build the pilot release

From a Linux x64 build host:

```sh
node scripts/build-pilot-release.mjs
# Linux archive + Windows cross-build + provisioning kit + docs + tests + audit + SHA256SUMS
```

Individual steps:

```sh
node scripts/package-portable.mjs --out release --platform linux
node scripts/package-portable.mjs --out release --platform win32 --cross
node scripts/build-firmware-kit.mjs --out release
node scripts/test-pilot-release.mjs --release release
node scripts/audit-distribution.mjs --release release
```

The cross-build is explicit and only supports Linux x64 → Windows x64. A native Windows release is
built on Windows with `installer/windows/build.ps1`; the .NET Framework compiler builds the
named-pipe host. The user never compiles TypeScript or runs `npm install`.

## 3. Linux (user scope)

```sh
tar -xzf opencode-buddy-0.3.0-linux-x64.tar.gz
cd opencode-buddy-0.3.0-linux-x64

./linux/install.sh --plugin-project /path/to/project          # dry-run
./linux/install.sh --plugin-project /path/to/project --apply  # install
~/.local/share/opencode-buddy/bin/opencode-buddy              # start
```

- Default prefix: `~/.local/share/opencode-buddy`.
- The plugin entry is added to that project's `opencode.json`/`opencode.jsonc`; other plugins,
  providers, MCP servers, skills and agents are preserved, with a timestamped backup.
- `--plugin-global` is explicit and edits the user OpenCode configuration.
- Optional systemd **user** unit: `./linux/install-service.sh --apply` writes and enables
  `opencode-buddy.service`. Without `--apply` it only prints the plan. No sudo and no system unit.
- Doctor: `./linux/doctor.sh` (read-only; never opens the port).
- Update: run the new archive's installer with the same prefix/project. The previous app is kept.
- Rollback: `./linux/install.sh --rollback --apply`.
- Uninstall: `./linux/uninstall.sh --plugin-project /path/to/project --apply`.
- Serial permissions: add the user to `dialout` and log out/in; never run as root.

## 4. Windows (user scope)

```powershell
Expand-Archive .\opencode-buddy-0.3.0-win32-x64.zip -DestinationPath .
cd .\opencode-buddy-0.3.0-win32-x64

powershell -ExecutionPolicy Bypass -File .\windows\install.ps1 `
  -PluginProject C:\path\to\project
powershell -ExecutionPolicy Bypass -File .\windows\install.ps1 `
  -PluginProject C:\path\to\project -Apply
& "$env:LOCALAPPDATA\opencode-buddy\bin\opencode-buddy.cmd"
```

- Default prefix: `%LOCALAPPDATA%\opencode-buddy`.
- The first `-Apply` compiles `pipe-host.exe` with the in-box .NET Framework compiler. No admin, no
  download. `-SkipPipeHost` is diagnostic only.
- Optional `-AutoStart` writes a hidden per-user Startup `.vbs`; no service, no elevation.
- Doctor: `.\windows\doctor.ps1`; rollback: `.\windows\rollback.ps1 -Apply`; uninstall:
  `.\windows\uninstall.ps1 -PluginProject C:\path\to\project -Apply`.
- The ZIP is unsigned. Follow the host's SmartScreen/script policy; never disable a security control.
- **Native validation is pending**: install, named pipe/ACL, COM discovery, plugin config, startup
  and shutdown must be recorded on a native Windows host before support is claimed.

## 5. Plugin configuration

The installer edits only the `plugins` (or legacy `plugin`) array and writes a timestamped backup.
The configured path must be a **directory**. Restart OpenCode normally after the change; never run
`opencode service restart` while an agent session is running. The plugin runs inside the server and
forwards only normalized, allowlisted state.

## 6. Firmware

Two procedures exist and must not be confused:

| Procedure | Use | Status |
| --- | --- | --- |
| Application-only update at `0x10000` | A device that already has the compatible bootloader, partitions and OTA selector | Validated in Phase 4.1/RC1; explicit approval per device |
| Blank-board kit (bootloader `0x0`, partitions `0x8000`, OTA `0xe000`, app `0x10000`) | A new ESP32-C3 Super Mini | Prepared and dry-run verified; **no hardware flash yet** |

The pilot kit is `release/opencode-buddy-provisioning-kit-0.3.0/` with
`provisioning/pilot-manifest.json`. It writes only those four parts; NVS and the unused partitions
are never written. `scripts/provision-esp32.mjs` registers the board MAC, checks chip/flash, refuses
a non-blank application without a reviewed reason, requires the board id, manifest digest and
registered MAC, writes, reads back and records the result. See
[provisioning/README.md](../provisioning/README.md).

**Blocker:** the preserved validated `firmware.bin` embeds Arduino core source paths containing the
build operator's home directory. The host packages are clean. The kit is blocked for handover until
the Product Owner accepts the closed-pilot risk or authorizes a path-clean rebuild and validation.
See [distribution gaps](pilot/distribution-gaps.md) §8. No flash is authorized by this document.

## 7. Verification and limitations

- `scripts/qa.sh` runs typecheck, lint, bridge/plugin/script tests, protocol, firmware host tests and
  the preview.
- `scripts/test-pilot-release.mjs` extracts the built archives and tests Linux install, upgrade,
  rollback, unit writing, uninstall, the Windows install logic (AUTOMATED/MOCK) and the kit dry-run
  in isolated directories.
- `scripts/audit-distribution.mjs` scans staged trees and archives for personal markers, private
  backups and unexpected binaries. The host packages pass; the kit has the documented firmware
  finding above.
- `node scripts/firmware-verify.mjs --manifest firmware/rc1-manifest.json --image <rc1.bin> --plan`
  verifies RC1 and prints the application-only plan; it never flashes.
- No enclosure STL exists (`hardware/enclosure/` has only a README); see
  [distribution gaps](pilot/distribution-gaps.md) §1.
