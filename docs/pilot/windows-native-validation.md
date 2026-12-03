# Native Windows validation — 0.3.0 host package

Date: 2026-12-03. This scenario is for a **native physical Windows 10/11 x64** computer, without
VMware USB passthrough. A Linux mock of `install.mjs --platform win32` is not a Windows validation.

Record for each step: command, output (sanitized), result, and the operator/date. Do not record
tokens, configuration files, personal paths or the device MAC in the shared report.

## Preconditions

| Item | Requirement |
| --- | --- |
| Host | native Windows 10/11 x64; no VM USB redirection |
| Node.js | 22+ in `PATH` |
| OpenCode | v2; restart normally, never `opencode service restart` during an agent session |
| Device | a provisioned Buddy, USB **data** cable, `303a:1001` |
| Package | `opencode-buddy-0.3.0-win32-x64.zip` and its published SHA-256 |
| Rights | normal user; no administrator |

Verify the archive before extracting:

```powershell
Get-FileHash .\opencode-buddy-0.3.0-win32-x64.zip -Algorithm SHA256
# compare with release/SHA256SUMS
```

Record `BUILD-INFO.json` (`version`, `nativeBuild:false`, `nativeValidation:false`).

## Scenario

1. **Install (dry-run then apply).**
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\windows\install.ps1 `
     -PluginProject C:\work\buddy-fixture
   # review: no file written, no service, no firmware
   powershell -ExecutionPolicy Bypass -File .\windows\install.ps1 `
     -PluginProject C:\work\buddy-fixture -Apply
   ```
   Expected: prefix `%LOCALAPPDATA%\opencode-buddy`, `bin\opencode-buddy.cmd`,
   `install.json`, and `app\bridge\dist\ipc\pipe-host.exe` after compilation. No elevation.

2. **Plugin load.** The fixture project must contain another plugin, an MCP entry and a provider
   entry. The installer adds only the Buddy plugin path and writes a timestamped backup. Start
   OpenCode normally, open a session, and confirm the plugin hello/version 0.1.1 in the Buddy log.

3. **Named Pipe.** Start `opencode-buddy.cmd`; confirm the plugin connects to the same runtime
   `%LOCALAPPDATA%\opencode-buddy-ipc`. Check the current-user-only ACL and the token file. Confirm a
   second local user cannot connect (if available). Confirm no remote pipe client is accepted.

4. **USB detection.** Plug the Buddy. Device Manager → Ports must show the Espressif CDC device
   (`303a:1001`). The bridge must auto-select it; with two Espressif devices, it must refuse and name
   the candidates (set `deviceSerial` or `port` explicitly).

5. **LIVE.** Run a real OpenCode turn. Confirm `bridge ready`, LIVE footer, real state, permission
   display (approve/deny in OpenCode), tokens, tools, MCP and SYSTEM version rows. No prompt, path or
   tool argument appears on the panel.

6. **Autostart.** Re-run with `-AutoStart -Apply`; log out and back in. Expected: one hidden bridge
   process, no visible console, no duplicate instance, clean shutdown at logoff. Remove the startup
   entry by uninstalling or deleting the recorded `.vbs`.

7. **Upgrade.** Install the next 0.3.x archive with the same prefix and project. Expected: app
   replaced, previous app retained under the prefix, plugin entry unchanged, settings preserved.

8. **Rollback.** `.\windows\rollback.ps1 -Apply`. Expected: previous app restored, the replaced app
   becomes the new rollback target, plugin entry/startup unchanged. A dry-run first is mandatory.

9. **Uninstall.** `.\windows\uninstall.ps1 -PluginProject C:\work\buddy-fixture -Apply`. Expected:
   Buddy app, previous copy, launchers, matching plugin entry and unchanged startup definition
   removed. OpenCode, other plugins, MCP servers, provider entries, settings and backups preserved.
   The firmware is untouched.

## Evidence and stop conditions

- Record the Windows edition/build, Node/OpenCode versions, archive SHA-256, COM port and USB
  parent serial, doctor output, and each step's result.
- A named-pipe ACL/token failure, a second-user connection, a wrong COM selection, a visible
  console, a duplicate instance, a failed rollback or any lost user configuration is a **FAIL**.
- SmartScreen/Defender or script-policy warnings are recorded, never bypassed. Do not disable a
  security control to make a step pass.
- Do not run a VMware USB campaign, a soak or an endurance test as part of this scenario. Those
  remain Phase 6 gates.

Only after all nine steps pass on the native host may the Windows archive be called
**natively validated**. Until then, the package remains `nativeValidation:false`.
