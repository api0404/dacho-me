param([string]$Executable = (Join-Path $PSScriptRoot 'dist\bridge.exe'))
$ErrorActionPreference = 'Stop'
Start-Process -FilePath (Resolve-Path -LiteralPath $Executable).Path
