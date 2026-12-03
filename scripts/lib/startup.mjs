// Pure generators for the optional user startup definitions. They only build
// text: nothing here writes a file, enables a unit or starts a process.

import { posix, win32 } from 'node:path';

export function linuxUnit(directory) {
  const launcher = posix.resolve(directory, 'bin', 'opencode-buddy-run');
  return `[Unit]
Description=OpenCode Buddy bridge (user)
After=default.target

[Service]
Type=simple
ExecStart=${launcher}
Restart=on-failure
RestartSec=5
# The bridge exits cleanly when OpenCode is absent; it must never block it.
KillMode=process

[Install]
WantedBy=default.target
`;
}

export function windowsStartupScript(directory) {
  const launcher = win32.resolve(directory, 'bin', 'opencode-buddy-run.cmd');
  // Hidden window, current user, no elevation. The caller decides whether to
  // place this file in the user's Startup folder.
  return `' OpenCode Buddy user startup (generated; no elevation)
Set shell = CreateObject("WScript.Shell")
shell.Run """" & "${launcher.replace(/"/g, '""')}" & """", 0, False
`;
}
