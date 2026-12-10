param([switch]$RemoveLocalState)
$ErrorActionPreference = 'Stop'
$taskName = 'dacho.me Digital Activity ' + [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) {
    Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
}
$root = Join-Path $env:LOCALAPPDATA 'dacho-me\digital-activity'
if ($RemoveLocalState) {
    if ((Read-Host 'Type REMOVE to delete local queue and enrollment') -eq 'REMOVE') {
        Remove-Item -LiteralPath $root -Recurse -Force
    }
}
Write-Output 'Autostart removed. Revoke the device in dacho.me. ActivityWatch and remote history are unchanged.'
