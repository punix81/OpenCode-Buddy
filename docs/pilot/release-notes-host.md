# OpenCode Buddy 0.3.0 — host distribution notes

This archive installs the **host software** for an already provisioned OpenCode Buddy. It does not
contain or flash firmware.

## Components

| Component | Version |
| --- | --- |
| Bridge | 0.3.0 |
| OpenCode plugin | 0.1.1 |
| Firmware on the device | 0.2.0 (pre-provisioned; not in this archive) |
| Protocol | 1 |

The archive contains the compiled bridge, the runtime `serialport` dependency (with platform
prebuilds), the plugin, the installer, the read-only doctor, the platform wrappers, the quick starts,
the printable gesture card, license texts and the SBOM. It contains no personal token, API key,
model, MCP configuration, path, OpenCode data or flash backup.

## Prerequisites

- Node.js **22 or newer** (not bundled)
- OpenCode v2
- Linux x64 or Windows 10/11 x64
- A normal user account; no administrator/root rights
- The Buddy connected with a USB **data** cable

## Install

- Linux: `./linux/install.sh --plugin-project /path/to/project`, review, then `--apply`.
- Windows: `powershell -ExecutionPolicy Bypass -File .\windows\install.ps1 -PluginProject C:\path`, review, then `-Apply`.

The first Windows `-Apply` compiles the current-user named-pipe host with the in-box .NET Framework
compiler. No download and no elevation are involved.

## Update, rollback and uninstall

- Update: run the newer archive's installer with the same prefix and plugin target. The previous app
  is retained.
- Rollback: Linux `./linux/install.sh --rollback --apply`; Windows `.\windows\rollback.ps1 -Apply`.
- Uninstall: Linux `./linux/uninstall.sh --plugin-project /path --apply`; Windows
  `.\windows\uninstall.ps1 -PluginProject C:\path -Apply`.

Only Buddy-owned files, the matching plugin entry and unchanged startup/unit files are removed.
OpenCode, other plugins, MCP servers, user configuration, settings and backups are preserved.

## Status and limits

- The Linux package was installed, upgraded, rolled back and uninstalled in isolated directories.
- The Windows archive was cross-built from Linux. **Native Windows validation of this exact archive
  is pending**; the named-pipe host is compiled on first install.
- The archive is unsigned. Follow the host's normal SmartScreen/script policy; never disable a
  security control.
- No telemetry, remote execution, automatic permission approval or network service is installed.

## Privacy

The device receives only normalized state, counters and aliases. It never receives prompts,
responses, tool arguments, shell commands, file contents, paths, session IDs or request IDs. Each
colleague installs their own OpenCode configuration; no personal configuration is shared.

## Licenses and support

Project license: MIT. Third-party notices, license texts and the CycloneDX SBOM are in this archive
(`THIRD_PARTY_NOTICES.md`, `THIRD_PARTY_LICENSES/`, `sbom.cdx.json`). For a pilot issue, send the
doctor output and the distribution version (`0.3.0`), never tokens, configuration or personal data.
