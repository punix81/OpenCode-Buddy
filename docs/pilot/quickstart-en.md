# OpenCode Buddy — Quick start (English)

**Pilot Edition 0.3.0.** OpenCode Buddy is a small round display that shows what your OpenCode agent
is doing: thinking, calling tools, waiting for a permission, failing, compacting or finishing. It is
a display and a request surface. It never approves a permission for you.

Your Buddy is already assembled and provisioned. **Do not flash it.** The firmware is the validated
image `e7149e62…` (firmware version 0.2.0, protocol v1). The host distribution is 0.3.0.

## 1. In the box

- One assembled OpenCode Buddy (ESP32-C3 Super Mini, 1.28" round display, touch pad).
- One USB-C **data** cable. A charge-only cable will not work.
- This quick start and the gesture card.

Wi-Fi and Bluetooth are disabled. USB carries power and data. The device sends nothing to the
network.

## 2. Prerequisites

| Item | Requirement |
| --- | --- |
| Computer | Linux x64, or Windows 10/11 x64 |
| Node.js | **22 or newer**, installed before you start |
| OpenCode | version 2 (verified with 2.4.1; the Windows baseline used 2.4.2) |
| USB | one free USB port and a data cable |
| Rights | a normal user account; **no administrator or root rights** |

Check Node.js:

```sh
node --version    # v22.x or newer
```

If Node.js is missing:

- Windows: install the LTS release from <https://nodejs.org> or run
  `winget install OpenJS.NodeJS.LTS`, then reopen PowerShell.
- Linux: use your distribution packages or the official Node.js LTS archive. Do not disable TLS
  verification or a corporate proxy to install it.

The Buddy works without OpenCode? No: the device stays OFFLINE without the OpenCode plugin. OpenCode
itself keeps working when the Buddy is absent.

## 3. Plug in

1. Connect the Buddy with the USB-C data cable.
2. The display shows the Buddy face and a source footer.
3. The first seconds may show `OFFLINE` or `STALE` until the bridge and the plugin are running.

On Linux, your user must be able to open the serial port. The usual fix is:

```sh
sudo usermod -aG dialout "$USER"
# then log out and back in
```

Never run the bridge as root. On Windows, the board appears as a COM port; no driver installation is
normally required for the native USB CDC device.

## 4. Install the host software

Extract the archive first and verify its SHA-256 against the published value. The installer is a
**dry-run by default**: it prints what it would change and writes nothing until you add `--apply`
(Linux) or `-Apply` (Windows).

### Linux (user scope, no sudo)

```sh
tar -xzf opencode-buddy-0.3.0-linux-x64.tar.gz
cd opencode-buddy-0.3.0-linux-x64

# 1. Preview
./linux/install.sh --plugin-project /path/to/your/project

# 2. Apply
./linux/install.sh --plugin-project /path/to/your/project --apply

# 3. Start the bridge
~/.local/share/opencode-buddy/bin/opencode-buddy
```

- Default prefix: `~/.local/share/opencode-buddy`.
- The plugin entry is added to that project's `opencode.json` or `opencode.jsonc`. Other plugins,
  providers, MCP servers, skills and agents are preserved; a timestamped backup is written first.
- Use `--plugin-global` instead of `--plugin-project` only if you want the plugin for every project.
  That edits your user OpenCode configuration; review the dry-run first.
- Optional systemd **user** service (no sudo):

  ```sh
  ./linux/install-service.sh --apply
  systemctl --user status opencode-buddy.service
  ```

  Without `--apply` it only prints the plan. To remove the service, use the uninstaller.

### Windows (user scope, no administrator)

```powershell
Expand-Archive .\opencode-buddy-0.3.0-win32-x64.zip -DestinationPath .
cd .\opencode-buddy-0.3.0-win32-x64

# 1. Preview
powershell -ExecutionPolicy Bypass -File .\windows\install.ps1 `
  -PluginProject C:\path\to\your\project

# 2. Apply
powershell -ExecutionPolicy Bypass -File .\windows\install.ps1 `
  -PluginProject C:\path\to\your\project -Apply

# 3. Start the bridge
& "$env:LOCALAPPDATA\opencode-buddy\bin\opencode-buddy.cmd"
```

- Default prefix: `%LOCALAPPDATA%\opencode-buddy`.
- The first `-Apply` compiles the current-user-only named-pipe host with the .NET Framework compiler
  that ships with Windows. This needs no administrator and no download.
- `-AutoStart` additionally writes a hidden per-user startup entry. It does not create a service and
  does not require elevation.
- The ZIP is unsigned. Follow your organisation's normal SmartScreen and script-policy rules. Do not
  disable Defender, SmartScreen or TLS verification.

The Windows package is prepared and cross-built for the pilot; **native validation of this exact
0.3.0 archive is still pending**. If Windows reports a problem, stop and report it with the doctor
output.

## 5. Configure OpenCode

The installer edits only the `plugins` (or legacy `plugin`) array and keeps a backup. If you prefer
to edit by hand, add the installed plugin directory:

```json
{
  "plugins": [
    "C:/Users/<you>/AppData/Local/opencode-buddy/app/plugin/opencode-buddy"
  ]
}
```

The path must be a **directory**, not a file. Restart OpenCode after the change so the server loads
the plugin. Do not run `opencode service restart` while an agent session is running: it kills that
session.

The plugin runs inside the OpenCode server and forwards only normalized, allowlisted state to the
local bridge. It does not send prompts, responses, tool arguments, file contents or paths to the
device.

## 6. The seven screens

Tap once to advance. The pager at the bottom shows where you are.

| # | Screen | What you read |
| --- | --- | --- |
| 1 | **BUDDY** | Expression and state, model/agent, source footer (`LIVE`, `MOCK`, `OFFLINE`, `STALE`), quiet mode, notification count. |
| 2 | **SESSION** | Elapsed execution time, model/agent, state, active session count. The chronometer freezes on the terminal value. |
| 3 | **TOKENS** | `SESSION TOTAL` with blue input and lilac output shares. It is session consumption, not a context percentage. `CTX --` until a verified occupancy exists. |
| 4 | **TOOLS** | Done, failed and running counts with six labelled category bars. Tool arguments and paths are never shown. |
| 5 | **MCP RADAR** | Online / total MCP servers on two orbits, `n/total shown` when the detail list is a subset, and cycling aliases. |
| 6 | **SYSTEM** | USB host, bridge readiness, OpenCode availability/version, firmware, bridge version, protocol major and a diagnostic code. |
| 7 | **SESSIONS** | Up to three visible rows of a four-row window, stable `S01`… aliases, per-session model/status/tokens, the focus row, a total and an AUTO/MANUAL line. |

Missing values show two dashes. Zero is a real value. Nothing on the screen is a prompt or a file.

## 7. The five gestures

| Gesture | How | Action |
| --- | --- | --- |
| **Short tap** | Quick press and release | Next screen. |
| **Double tap** | Two short taps within 350 ms | Back to the BUDDY screen. |
| **Triple tap** | Three short taps; the second release waits 240 ms | Next session and the SESSIONS screen. Enters **MANUAL** focus. After the last session it returns to **AUTO**. |
| **Long press** | Hold at least 1.5 s, then release | Toggle quiet mode (motion stops, data still updates). |
| **Very long press** | Hold through 5 s | Reset local preferences (language, quiet mode, last screen) and return to **AUTO**. A toast confirms it. |

After 60 seconds without a touch, a dashboard returns to BUDDY. This auto-return is suspended in
quiet mode.

The touch pad is behind the shell: press the centre of the face, not the rim. A permission is never
approved by a gesture; approve or deny it in OpenCode.

## 8. AUTO and MANUAL focus

Several OpenCode clients or sessions can run at once. The bridge chooses one **focus** session.

- **AUTO (default)** — the highest-priority session wins: a pending permission or question outranks
  error, retrying, compacting, working, thinking, generating, success, interrupted and idle. At equal
  priority, the most recently updated session wins, with a 5-second anti-oscillation hold. A new
  permission still takes the focus immediately.
- **MANUAL** — triple tap pins the next session. A pending permission or question in another session
  temporarily takes the screen; resolving it returns to your pin. If the pinned session closes,
  detaches or disappears, the bridge falls back to AUTO. Very long press or a bridge restart also
  returns to AUTO.

The SESSIONS screen shows the mode (`AUTO` or `MANUAL FOCUS Sxx`) and the alias range. A detached
session stays visible as OFFLINE for five minutes, never takes focus and never counts as active.

## 9. Optional automatic start

- Linux: `./linux/install-service.sh --apply` writes and enables a systemd **user** unit. Check it
  with `systemctl --user status opencode-buddy.service`; read logs with
  `journalctl --user -u opencode-buddy.service`.
- Windows: re-run the installer with `-AutoStart -Apply`. It writes
  `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\opencode-buddy.vbs`, which starts the
  bridge hidden at your next login. Remove it by uninstalling or by deleting that file.

The bridge is optional: OpenCode keeps working if the Buddy or the bridge is absent.

## 10. Diagnostics

Run the read-only doctor. It never opens the serial port, writes a file or uses the network.

```sh
# Linux
./linux/doctor.sh

# Windows
powershell -ExecutionPolicy Bypass -File .\windows\doctor.ps1
```

It checks Node.js, the Buddy configuration, the OpenCode CLI, the IPC runtime and lock, the Espressif
USB device and your serial permissions. A missing device is a warning, not a fatal error. Add
`--json` (Linux) for machine-readable output.

For a source checkout only, the bridge also has a link diagnostic:

```sh
cd bridge && npm run diagnose
```

`npm run diagnose` opens the port, so stop the live bridge first. Never run two processes on the same
serial port. The packaged distribution uses the read-only doctor above.

## 11. Troubleshooting

| Symptom | Check |
| --- | --- |
| No device found | Use a USB **data** cable, try another port, check `lsusb` (Linux) or Device Manager → Ports (Windows). The device is `303a:1001`. |
| `permission denied` on Linux | Add your user to `dialout`, then log out and back in. Do not run as root. |
| `could not open port` / busy | Another process owns the port. Stop the old bridge or diagnostic first; two processes must never share it. |
| Panel stays OFFLINE | Is the bridge running? Is the plugin configured in the project you are using? Restart OpenCode normally. Run the doctor. |
| Panel shows another project | Several OpenCode clients share one bridge. Triple tap to pin the session you want; AUTO returns to the highest-priority session. |
| Permission shown but nothing happens | Approve or deny in OpenCode. The Buddy is a display and a request surface, never an approval authority. |
| Screen frozen or wrong language | Very long press resets local preferences. If it persists, replug the device and check the bridge log. |
| Startup does not run | Linux: `systemctl --user status opencode-buddy.service` and the journal. Windows: check the Startup folder file and the launcher path. |
| Windows named-pipe error | Re-run `windows\install.ps1 -Apply` so the pipe host is compiled; check that `opencode-buddy` is not already running. |

Do not fix a USB handshake by raising timeouts or buffer sizes. The ESP32-C3 self-echo at cold boot
is a known constraint; the firmware and bridge already recover from it.

## 12. Update, rollback and uninstall

- **Update** — extract the new archive and run its installer with the same prefix and plugin target.
  The previous app is kept for rollback.
- **Rollback** — Linux: `./linux/install.sh --rollback --apply`; Windows:
  `.\windows\rollback.ps1 -Apply`. It swaps the app back and keeps the replaced version as the new
  rollback target. The plugin entry, startup definition, unit and settings are not changed.
- **Uninstall** — Linux:

  ```sh
  ./linux/uninstall.sh --plugin-project /path/to/your/project --apply
  ```

  Windows:

  ```powershell
  .\windows\uninstall.ps1 -PluginProject C:\path\to\your\project -Apply
  ```

  The uninstaller removes only the Buddy app, its previous copy, its launchers, its matching plugin
  entry and any unchanged startup/unit file it recorded. OpenCode, other plugins, MCP servers, user
  configuration, settings and backups are preserved. The firmware is never erased.

## 13. Privacy

- The device receives only normalized state, counters and aliases. It never receives prompts,
  responses, tool arguments, shell commands, file contents, paths, session IDs or request IDs.
- The host package contains no personal token, API key, model, MCP configuration, path, OpenCode
  data or flash backup. Each user installs their own configuration.
- No telemetry, no remote execution, no automatic permission approval, no network service.
- Diagnostics are opt-in, local and sanitized.

## 14. Licenses and support

The project is MIT-licensed. Third-party notices and the SBOM are in the archive
(`THIRD_PARTY_NOTICES.md`, `THIRD_PARTY_LICENSES/`, `sbom.cdx.json`). The firmware links the Arduino
core (LGPL-2.1), ESP-IDF (Apache-2.0), LovyanGFX (BSD-2) and ArduinoJson (MIT); the source and
rebuild instructions are in the repository.

For a pilot issue, send the doctor output and the exact distribution version (`0.3.0`), not your
tokens, configuration or personal data.
