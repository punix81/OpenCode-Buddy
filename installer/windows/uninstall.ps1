param(
  [string]$Prefix = "$env:LOCALAPPDATA\opencode-buddy",
  [string]$PluginProject = "",
  [switch]$PluginGlobal,
  [switch]$Apply
)

# Removes only the OpenCode Buddy app prefix, its launchers, its plugin entry and
# the startup definition it owns. OpenCode, other plugins, MCP servers and user
# data are preserved. Dry-run unless -Apply is given.
$ErrorActionPreference = "Stop"
$arguments = @{ Prefix = $Prefix; Uninstall = $true }
if ($PluginProject -ne "") { $arguments.PluginProject = $PluginProject }
if ($PluginGlobal) { $arguments.PluginGlobal = $true }
if ($Apply) { $arguments.Apply = $true }
& (Join-Path $PSScriptRoot "install.ps1") @arguments
exit $LASTEXITCODE
