# Fetch new dacho.me backups. Runs hourly as a scheduled task; installed by setup.ps1.
param([switch]$Force)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

$done = 'last-success.txt'
if (-not $Force -and (Test-Path $done) -and (Get-Item $done).LastWriteTime -gt (Get-Date).AddHours(-6)) { exit 0 }

function Write-Log($Text) { Add-Content 'sync.log' ('{0:yyyy-MM-dd HH:mm:ss} {1}' -f (Get-Date), $Text) }

function Invoke-Tool([string]$File, [string[]]$Arguments) {
    # Windows PowerShell treats redirected stderr as an error, so check the exit code instead.
    $ErrorActionPreference = 'Continue'
    $output = & $File @Arguments 2>&1 | ForEach-Object { "$_" }
    if ($LASTEXITCODE -ne 0) { throw "$File $($Arguments[0]) failed: $($output -join ' ')" }
    $output
}

try {
    if ((Test-Path 'sync.log') -and (Get-Item 'sync.log').Length -gt 1MB) { Move-Item 'sync.log' 'sync.old.log' -Force }
    $config = Get-Content 'config.json' -Raw | ConvertFrom-Json
    $password = [Net.NetworkCredential]::new('', (Get-Content 'password.txt' | ConvertTo-SecureString)).Password
    $env:RESTIC_PASSWORD = $password
    $env:RESTIC_FROM_PASSWORD = $password
    $env:RESTIC_REPOSITORY = $config.folder
    $restic = Join-Path $PSScriptRoot 'restic.exe'
    $source = @('--no-lock', '--from-repo', 'sftp:dacho-backup:/repo',
        '-o', 'sftp.command=ssh -F ssh_config dacho-backup -s sftp')

    if (-not (Test-Path (Join-Path $config.folder 'config'))) {
        Invoke-Tool $restic (@('init', '--copy-chunker-params') + $source) | Out-Null
    }
    Invoke-Tool $restic @('unlock') | Out-Null
    Invoke-Tool $restic (@('copy', '--quiet') + $source) | Out-Null

    $checked = 'last-check.txt'
    if (-not (Test-Path $checked) -or (Get-Item $checked).LastWriteTime -lt (Get-Date).AddDays(-7)) {
        Invoke-Tool $restic @('forget', '--quiet', '--group-by', 'host,tags', '--keep-daily', '14',
            '--keep-weekly', '8', '--keep-monthly', '12', '--prune') | Out-Null
        Invoke-Tool $restic @('check', '--quiet', '--read-data') | Out-Null
        Set-Content $checked (Get-Date -Format o)
    }

    # Tell the server which backup is safe here, so it can warn when copies get old.
    $snapshots = (Invoke-Tool $restic @('snapshots', '--json', '--latest', '1', '--group-by', 'host,tags')) -join ''
    $newest = [regex]::Matches($snapshots, '"time":"([^"]+)"') | ForEach-Object { $_.Groups[1].Value } | Sort-Object | Select-Object -Last 1
    if (-not $newest) { throw 'No backup found after copying.' }
    Set-Content 'report.json' ('{"snapshot":"' + $newest + '"}') -Encoding Ascii
    Set-Content 'report.batch' "put report.json status/$($config.name).json" -Encoding Ascii
    Invoke-Tool 'sftp' @('-F', 'ssh_config', '-b', 'report.batch', 'dacho-backup') | Out-Null
    Set-Content $done $newest
    Write-Log "OK, newest backup $newest"
} catch {
    Write-Log "FAILED: $_"
    Write-Error "$_" -ErrorAction Continue
    exit 1
}
