param(
  [string]$Prefix = "$env:LOCALAPPDATA\opencode-buddy"
)

# Read-only diagnostic: Node, configuration, OpenCode CLI, IPC runtime, USB
# device enumeration and serial permissions. It never opens the port, writes a
# file or contacts the network.
$ErrorActionPreference = "Stop"
& (Join-Path $PSScriptRoot "install.ps1") -Prefix $Prefix -Diagnose
exit $LASTEXITCODE
