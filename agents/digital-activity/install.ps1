param([string]$Executable = (Join-Path $PSScriptRoot 'dist\bridge.exe'))
$ErrorActionPreference = 'Stop'
$root = Join-Path $env:LOCALAPPDATA 'dacho-me\digital-activity'
New-Item -ItemType Directory -Force $root | Out-Null
$user = [System.Security.Principal.WindowsIdentity]::GetCurrent()
$taskName = 'dacho.me Digital Activity ' + $user.User.Value
$legacy = Get-ScheduledTask -TaskName 'dacho.me Digital Activity' -ErrorAction SilentlyContinue
if ($legacy -and $legacy.Principal.UserId -in @($user.Name, $user.User.Value)) {
    Stop-ScheduledTask -InputObject $legacy -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -InputObject $legacy -Confirm:$false
}
# Protect local queue/config and DPAPI blob before enrollment.
$acl = New-Object System.Security.AccessControl.DirectorySecurity
$acl.SetOwner($user.User)
$rule = New-Object System.Security.AccessControl.FileSystemAccessRule($user.User,'FullControl','ContainerInherit,ObjectInherit','None','Allow')
$acl.SetAccessRuleProtection($true,$false)
$acl.AddAccessRule($rule)
Set-Acl $root $acl

$target = Join-Path $root 'bridge.exe'
if (!(Test-Path -LiteralPath $Executable)) {
    $adjacent = Join-Path $PSScriptRoot 'bridge.exe'
    if (Test-Path -LiteralPath $adjacent) { $Executable = $adjacent }
}
$source = (Resolve-Path -LiteralPath $Executable).Path
if ($source -ne $target) {
    if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) {
        Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
    }
    Copy-Item -LiteralPath $source -Destination $target -Force
}
if (!(Test-Path -LiteralPath (Join-Path $root 'config.json'))) {
    & $target enroll
    if ($LASTEXITCODE -ne 0) { throw 'Enrollment not completed. Correct the problem and rerun install.ps1.' }
}
$action = New-ScheduledTaskAction -Execute $target -Argument 'run'
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $user.Name
$trigger.Delay = 'PT30S'
$principal = New-ScheduledTaskPrincipal -UserId $user.Name -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 2)
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'Opt-in sanitized ActivityWatch bridge' -Force | Out-Null
Start-ScheduledTask -TaskName $taskName
Write-Output "Installed. Run '$target status' or '$target pause' to control uploads."
