$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
foreach ($file in 'install.ps1', 'uninstall.ps1', 'register-client.ps1') {
    $tokens = $null
    $errors = $null
    [void][System.Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot $file), [ref]$tokens, [ref]$errors)
    if ($errors) { throw "$file failed PowerShell syntax validation." }
}
py -3.12 -m venv .build-venv
& .\.build-venv\Scripts\python.exe -m pip install -r requirements-build.txt
if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed.' }
& .\.build-venv\Scripts\python.exe -m pip check
if ($LASTEXITCODE -ne 0) { throw 'Dependency check failed.' }
& .\.build-venv\Scripts\python.exe -m unittest -v
if ($LASTEXITCODE -ne 0) { throw 'Bridge tests failed.' }
& .\.build-venv\Scripts\python.exe -m PyInstaller --clean --noconfirm --onefile --windowed --name bridge --add-data 'register-client.ps1:.' setup_client.py
if ($LASTEXITCODE -ne 0) { throw 'Packaging failed.' }
$smoke = Start-Process -FilePath .\dist\bridge.exe -ArgumentList '--self-test' -PassThru
if (!$smoke.WaitForExit(90000)) {
    $smoke.Kill()
    throw 'Windows client smoke timed out.'
}
if ($smoke.ExitCode -ne 0) {
    $log = Join-Path $env:TEMP 'dacho-windows-smoke.log'
    if (Test-Path -LiteralPath $log) { Get-Content -LiteralPath $log }
    throw 'Windows client and Scheduled Task smoke failed.'
}

$hash = (Get-FileHash -LiteralPath .\dist\bridge.exe -Algorithm SHA256).Hash.ToLowerInvariant()
Set-Content -LiteralPath .\dist\SHA256SUMS.txt -Encoding ascii -Value "$hash  bridge.exe"
Write-Output "Installer SHA256: $hash"

$versions = & .\.build-venv\Scripts\python.exe -m pip freeze
if ($LASTEXITCODE -ne 0) { throw 'Dependency inventory failed.' }
Set-Content -LiteralPath .\dist\build-dependencies.txt -Encoding utf8 -Value $versions
