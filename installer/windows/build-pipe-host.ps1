param(
  [string]$BridgeDir = (Join-Path $PSScriptRoot "../../bridge"),
  [string]$Out = ""
)

# Compiles the current-user-only named-pipe host with the .NET Framework
# compiler that ships with Windows. No administrator rights, no network access.
# On a source checkout the default BridgeDir is <repo>/bridge; in the portable
# package the installer passes app\bridge explicitly.
$ErrorActionPreference = "Stop"
$source = Join-Path $PSScriptRoot "pipe-host.cs"
if (-not (Test-Path -LiteralPath $source)) { throw "pipe-host.cs not found next to this script" }
if ($Out -eq "") { $Out = Join-Path $BridgeDir "dist/ipc" }

$candidates = @(
  (Join-Path $env:WINDIR "Microsoft.NET/Framework64/v4.0.30319/csc.exe"),
  (Join-Path $env:WINDIR "Microsoft.NET/Framework/v4.0.30319/csc.exe")
)
$compiler = $candidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if (-not $compiler) {
  throw "The Windows .NET Framework C# compiler (csc.exe 4.x) is required to build the named-pipe host."
}

New-Item -ItemType Directory -Path $Out -Force | Out-Null
& $compiler /nologo /target:exe /optimize+ "/out:$Out/pipe-host.exe" $source
if ($LASTEXITCODE -ne 0) { throw "Windows pipe host compilation failed." }
Write-Host "pipe host: $(Join-Path $Out 'pipe-host.exe')"
