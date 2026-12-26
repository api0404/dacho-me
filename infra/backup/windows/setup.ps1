# Set up this Windows computer to fetch dacho.me backups. Safe to run again.
# Needs your normal SSH access to the server; no administrator rights.
param(
    [Parameter(Mandatory)][string]$Server,
    [string]$User = 'niki',
    [string]$Name = ($env:COMPUTERNAME -replace '[^A-Za-z0-9-]', ''),
    [string]$Folder = (Join-Path $env:USERPROFILE 'dacho-backup')
)
$ErrorActionPreference = 'Stop'
$version = '0.20.0'
$checksum = 'bba9061c3dce081701ab353ec8cb73a78be73b71a538aad560f2d1067602b7fe'
$app = Join-Path $env:LOCALAPPDATA 'dacho-backup'
New-Item -ItemType Directory -Force $app | Out-Null
Copy-Item (Join-Path $PSScriptRoot 'sync.ps1') $app -Force
Set-Location $app

if (-not (Test-Path 'restic.exe')) {
    Write-Host 'Downloading restic...'
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $ProgressPreference = 'SilentlyContinue'
    $file = "restic_${version}_windows_amd64"
    Invoke-WebRequest "https://github.com/restic/restic/releases/download/v$version/$file.zip" -OutFile 'restic.zip' -UseBasicParsing
    if ((Get-FileHash 'restic.zip' -Algorithm SHA256).Hash -ne $checksum) {
        Remove-Item 'restic.zip'
        throw 'The restic download does not match its expected checksum.'
    }
    Expand-Archive 'restic.zip' 'unpacked' -Force
    Move-Item "unpacked/$file.exe" 'restic.exe' -Force
    Remove-Item 'restic.zip', 'unpacked' -Recurse
}

if (-not (Test-Path 'key')) {
    $keygen = Start-Process 'ssh-keygen' '-q -t ed25519 -N "" -C dacho-backup -f key' -NoNewWindow -Wait -PassThru
    if ($keygen.ExitCode -ne 0) { throw 'Could not create the SSH key.' }
}

Write-Host "Registering $Name on the server..."
$hostKey = Get-Content 'key.pub' | ssh "$User@$Server" "sudo -n dacho-backup add-device $Name"
if ($LASTEXITCODE -ne 0 -or "$hostKey" -notmatch '^ssh-ed25519 \S+$') { throw "Could not register this computer. Check that 'ssh $User@$Server' works." }
Set-Content 'known_hosts' "$Server $hostKey" -Encoding Ascii
Set-Content 'ssh_config' -Encoding Ascii @"
Host dacho-backup
    HostName $Server
    User dacho-backup
    IdentityFile key
    IdentitiesOnly yes
    UserKnownHostsFile known_hosts
    HostKeyAlgorithms ssh-ed25519
    StrictHostKeyChecking yes
    BatchMode yes
    ConnectTimeout 15
    ServerAliveInterval 30
"@
@{ folder = $Folder; name = $Name } | ConvertTo-Json | Set-Content 'config.json' -Encoding UTF8

$password = ssh "$User@$Server" 'sudo -n cat /etc/dacho-me-backup/password'
if ($LASTEXITCODE -ne 0 -or -not $password) { throw 'Could not read the recovery password.' }
Write-Host "`nRecovery password: $password"
Write-Host 'Save it in your password manager now. Without it, no backup can ever be opened.'
Read-Host 'Press Enter once it is saved' | Out-Null
# Windows encrypts this copy for your user account only.
ConvertTo-SecureString $password -AsPlainText -Force | ConvertFrom-SecureString | Set-Content 'password.txt'

Write-Host 'Fetching the first backup...'
& (Join-Path $app 'sync.ps1') -Force
if ($LASTEXITCODE -ne 0) { throw "The first copy failed. See $app\sync.log" }

$script = Join-Path $app 'sync.ps1'
$action = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument "--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$script`""
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(5) -RepetitionInterval (New-TimeSpan -Hours 1)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 2)
Register-ScheduledTask -TaskName 'dacho.me backup' -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
Write-Host "`nDone. Backups are in $Folder and update automatically while this computer is online."
