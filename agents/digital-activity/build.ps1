$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
foreach ($file in 'install.ps1', 'uninstall.ps1') {
    $tokens = $null
    $errors = $null
    [void][System.Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot $file), [ref]$tokens, [ref]$errors)
    if ($errors) { throw "$file failed PowerShell syntax validation." }
}
py -3.12 -m venv .build-venv
& .\.build-venv\Scripts\python.exe -m pip install -r requirements-build.txt
if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed.' }
& .\.build-venv\Scripts\python.exe -m unittest -v
if ($LASTEXITCODE -ne 0) { throw 'Bridge tests failed.' }
& .\.build-venv\Scripts\python.exe -m PyInstaller --clean --noconfirm --onefile --name bridge bridge.py
if ($LASTEXITCODE -ne 0) { throw 'Packaging failed.' }
& .\dist\bridge.exe --help
if ($LASTEXITCODE -ne 0) { throw 'Executable smoke failed.' }
