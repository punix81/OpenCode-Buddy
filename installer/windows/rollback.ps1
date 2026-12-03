param(
  [string]$Prefix = "$env:LOCALAPPDATA\opencode-buddy",
  [switch]$Apply
)

# Swaps the installed app with the previous version kept by the last upgrade.
# A dry-run is the default; -Apply performs the swap. The plugin entry, startup
# definition and settings are not changed.
$ErrorActionPreference = "Stop"
$arguments = @{ Prefix = $Prefix; Rollback = $true }
if ($Apply) { $arguments.Apply = $true }
& (Join-Path $PSScriptRoot "install.ps1") @arguments
exit $LASTEXITCODE
