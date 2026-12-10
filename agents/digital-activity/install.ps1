param([Parameter(Mandatory=$true)][string]$Executable)
$ErrorActionPreference = 'Stop'
$root = Join-Path $env:LOCALAPPDATA 'dacho-me\digital-activity'
New-Item -ItemType Directory -Force $root | Out-Null
$user = [System.Security.Principal.WindowsIdentity]::GetCurrent()
# Protect local queue/config and DPAPI blob before enrollment.
$acl = New-Object System.Security.AccessControl.DirectorySecurity
$acl.SetOwner($user.User)
$rule = New-Object System.Security.AccessControl.FileSystemAccessRule($user.User,'FullControl','ContainerInherit,ObjectInherit','None','Allow')
$acl.SetAccessRuleProtection($true,$false)
$acl.AddAccessRule($rule)
Set-Acl $root $acl
$target = Join-Path $root 'bridge.exe'
if (Test-Path $target) { throw 'Existing installation: uninstall or update manually without resetting state.' }
Copy-Item (Resolve-Path $Executable) $target
& $target enroll
if ($LASTEXITCODE -ne 0) { throw 'Enrollment not completed. No scheduled task installed.' }
$taskName = 'dacho.me Digital Activity'
$action = New-ScheduledTaskAction -Execute $target -Argument 'run'
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $user.Name
$trigger.Delay = 'PT30S'
$principal = New-ScheduledTaskPrincipal -UserId $user.Name -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 2)
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'Opt-in sanitized ActivityWatch bridge' | Out-Null
Start-ScheduledTask -TaskName $taskName
Write-Output "Installed. Run '$target status' or '$target pause' to control uploads."
