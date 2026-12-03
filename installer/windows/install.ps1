param(
  [string]$Prefix = "$env:LOCALAPPDATA\opencode-buddy",
  [string]$PluginProject = "",
  [switch]$PluginGlobal,
  [switch]$AutoStart,
  [string]$StartupOutput = "",
  [switch]$Uninstall,
  [switch]$Rollback,
  [switch]$Diagnose,
  [switch]$Apply,
  [switch]$SkipPipeHost
)

# User-scoped wrapper around the portable installer.
# - No administrator rights, no service, no firmware flash.
# - Dry-run unless -Apply is given (except -Diagnose, which is read-only).
# - Node.js 22+ is verified, never installed silently.
$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$installer = Join-Path $here "install.mjs"
if (-not (Test-Path $installer)) { $installer = Join-Path $here "..\install.mjs" }
if (-not (Test-Path $installer)) { throw "install.mjs not found (expected next to this script or one level up)" }

$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCommand) {
  Write-Host "Node.js 22 or newer is required and was not found in PATH." -ForegroundColor Red
  Write-Host "Install the LTS release from https://nodejs.org or run: winget install OpenJS.NodeJS.LTS"
  Write-Host "Close and reopen PowerShell, then re-run this installer. Nothing was installed."
  exit 2
}
$nodeExe = if ($nodeCommand.Path) { $nodeCommand.Path } else { $nodeCommand.Source }
$nodeVersion = & $nodeExe -p "process.versions.node"
if ($LASTEXITCODE -ne 0 -or [int]($nodeVersion.Split('.')[0]) -lt 22) {
  Write-Host "Node.js 22 or newer is required; found $nodeVersion." -ForegroundColor Red
  Write-Host "Nothing was installed."
  exit 2
}

$opencode = Get-Command opencode -ErrorAction SilentlyContinue
if (-not $opencode) {
  Write-Host "WARN OpenCode CLI not found in PATH; install OpenCode v2 before using LIVE mode." -ForegroundColor Yellow
}

# Compile the named-pipe host on first install. The portable package is built
# without a Windows compiler, so this step uses the in-box .NET Framework csc.exe.
if ($SkipPipeHost) {
  Write-Host "WARN named-pipe host skipped; the plugin IPC will not work on Windows." -ForegroundColor Yellow
}
$pipeHost = Join-Path $here "..\app\bridge\dist\ipc\pipe-host.exe"
if ($Apply -and -not $Uninstall -and -not $Rollback -and -not $SkipPipeHost -and -not (Test-Path $pipeHost)) {
  $builder = Join-Path $here "build-pipe-host.ps1"
  if (-not (Test-Path $builder)) { throw "Named-pipe host missing and build-pipe-host.ps1 not found." }
  & $builder -BridgeDir (Join-Path $here "..\app\bridge")
  if ($LASTEXITCODE -ne 0) { throw "Named-pipe host compilation failed; the app was not installed." }
}

$arguments = @("--prefix", $Prefix, "--platform", "win32")
if ($PluginProject -ne "") { $arguments += @("--plugin-project", $PluginProject) }
if ($PluginGlobal) { $arguments += "--plugin-global" }
if ($Uninstall) { $arguments += "--uninstall" }
if ($Rollback) { $arguments += "--rollback" }
if ($Diagnose) { $arguments += "--diagnose" }
if ($AutoStart) {
  if ($Uninstall -or $Rollback) { throw "Choose either -Uninstall/-Rollback or -AutoStart." }
  $startup = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\Startup\opencode-buddy.vbs"
  $arguments += @("--autostart-output", $startup)
}
if ($StartupOutput -ne "") {
  if ($AutoStart) { throw "Choose either -AutoStart or -StartupOutput." }
  $arguments += @("--autostart-output", $StartupOutput)
}
if ($Apply) { $arguments += "--apply" }

Write-Host "OpenCode Buddy Windows installer (user scope)"
Write-Host "prefix: $Prefix"
Write-Host "node:   $nodeVersion"
Write-Host "Dry-run unless -Apply is given; no administrator rights; no firmware flash."
& $nodeExe $installer @arguments
exit $LASTEXITCODE
