# Windows installation — Pilot Edition 0.3.0

Status: **prepared and cross-built; native validation of this exact archive is pending.** The
Windows x64 tree was built from Linux x64 for the pilot and is labelled `nativeValidation: false` in
`BUILD-INFO.json`. Do not treat a Linux mock as Windows validation.

The installer is user-scoped: no administrator rights, no service, no firmware flash, no network
service. It uses the in-box .NET Framework compiler to build the current-user-only named-pipe host on
first install.

## Prerequisites

| Item | Requirement |
| --- | --- |
| OS | Windows 10 or 11 x64 |
| Node.js | **22 or newer** in `PATH`; it is not bundled |
| OpenCode | v2 (the Phase 6 baseline used 2.4.2) |
| Device | an already provisioned Buddy on a USB **data** cable |
| Rights | a normal user account; no elevation |

If Node.js is missing, install the LTS release from <https://nodejs.org> or run
`winget install OpenJS.NodeJS.LTS`, then reopen PowerShell. The installer detects the version and
never installs it silently.

## Install

From the extracted archive:

```powershell
# 1. Preview (writes nothing)
powershell -ExecutionPolicy Bypass -File .\windows\install.ps1 `
  -PluginProject C:\path\to\your\project

# 2. Apply
powershell -ExecutionPolicy Bypass -File .\windows\install.ps1 `
  -PluginProject C:\path\to\your\project -Apply

# 3. Start
& "$env:LOCALAPPDATA\opencode-buddy\bin\opencode-buddy.cmd"
```

- Default prefix: `%LOCALAPPDATA%\opencode-buddy`.
- `-PluginProject` edits that project's `opencode.json`/`opencode.jsonc` plugin array, preserves the
  rest and writes a timestamped backup. `-PluginGlobal` is explicit and edits the user OpenCode
  configuration.
- `-AutoStart` writes `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\opencode-buddy.vbs`
  (hidden, current user). It does not create a service or require elevation.
- `-StartupOutput FILE` writes an isolated startup definition for inspection.
- `-SkipPipeHost` is diagnostic only; without the pipe host, the plugin cannot reach the bridge.

The first `-Apply` compiles `app\bridge\dist\ipc\pipe-host.exe` with
`%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe` (or the 32-bit Framework path). No download
and no administrator rights are involved. If the compiler is blocked by policy, stop and report it;
do not disable a security control.

## Doctor, rollback, uninstall

```powershell
# Read-only: Node, config, OpenCode, IPC, USB enumeration, serial permissions
powershell -ExecutionPolicy Bypass -File .\windows\doctor.ps1

# Swap the app with the previous version (dry-run first)
powershell -ExecutionPolicy Bypass -File .\windows\rollback.ps1
powershell -ExecutionPolicy Bypass -File .\windows\rollback.ps1 -Apply

# Remove only Buddy-owned files (dry-run first)
powershell -ExecutionPolicy Bypass -File .\windows\uninstall.ps1 `
  -PluginProject C:\path\to\your\project
powershell -ExecutionPolicy Bypass -File .\windows\uninstall.ps1 `
  -PluginProject C:\path\to\your\project -Apply
```

The uninstaller removes the app, its previous copy, launchers, the matching plugin entry and any
unchanged startup definition it recorded. OpenCode, other plugins, MCP servers, user configuration,
settings and backups are preserved. The firmware is never erased.

## Native validation still required

1. Install on a native Windows 10/11 host without VMware USB passthrough.
2. Verify the named pipe, token/descriptor and ACL behaviour, including a second local user if
   possible.
3. Verify COM discovery with the real ESP32-C3 and the explicit multi-device workflow.
4. Verify plugin install into a real JSON/JSONC OpenCode configuration, with a backup.
5. Verify startup after login, single instance and clean shutdown.
6. Record unsigned-archive/SmartScreen warnings; never bypass Defender or SmartScreen.
7. Record the results in the internal per-board manufacturing checklist (not included in this
   colleague package).

## Build from source (native Windows, source checkout only)

This section is for a source checkout; the portable archive does not include `build.ps1`.

```powershell
cd <repo>
powershell -ExecutionPolicy Bypass -File installer\windows\build.ps1
```

This compiles the pipe host and the TypeScript bridge, stages the app tree, and creates the ZIP plus
its SHA-256 under `release\`. The source build must be done on Windows for a native package; the
pilot archive is the explicit cross-built exception.

## Firmware

No firmware is included or flashed. The Buddy is already provisioned. A blank board requires the
separate internal kit procedure, not an application-only update; that kit is not part of this host
package.
