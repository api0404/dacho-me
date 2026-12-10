param([Parameter(Mandatory)][ValidateSet('Protect','Register','Start','Stop','Status','Remove','Test')][string]$Action)
$ErrorActionPreference = 'Stop'
$user = [System.Security.Principal.WindowsIdentity]::GetCurrent()
$taskName = 'dacho.me Digital Activity ' + $user.User.Value
$root = Join-Path $env:LOCALAPPDATA 'dacho-me\digital-activity'
$client = Join-Path $root 'DachoActivity.exe'

function Protect-Directory($path) {
    New-Item -ItemType Directory -Force $path | Out-Null
    $acl = New-Object System.Security.AccessControl.DirectorySecurity
    $acl.SetOwner($user.User)
    $rule = New-Object System.Security.AccessControl.FileSystemAccessRule($user.User,'FullControl','ContainerInherit,ObjectInherit','None','Allow')
    $acl.SetAccessRuleProtection($true,$false)
    $acl.AddAccessRule($rule)
    Set-Acl -LiteralPath $path -AclObject $acl
}

if ($Action -eq 'Protect') {
    Protect-Directory $root
    exit
}

if ($Action -eq 'Status') {
    $task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
    if ($task) { Write-Output $task.State.ToString() } else { Write-Output 'Missing' }
    exit
}
if ($Action -eq 'Stop') {
    $task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
    if ($task) { Stop-ScheduledTask -InputObject $task }
    exit
}

if ($Action -eq 'Start') {
    Start-ScheduledTask -TaskName $taskName
    exit
}

if ($Action -eq 'Remove') {
    $old = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
    if ($old) {
        Stop-ScheduledTask -InputObject $old -ErrorAction SilentlyContinue
        Unregister-ScheduledTask -InputObject $old -Confirm:$false
    }
    exit
}

# Use a unique task and no client process in CI.
if ($Action -eq 'Test') {
    $taskName += ' test ' + [Guid]::NewGuid().ToString()
    $client = Join-Path $env:SystemRoot 'System32\cmd.exe'
}
$argument = if ($Action -eq 'Test') { '/C exit 0' } else { '--run' }
$taskAction = New-ScheduledTaskAction -Execute $client -Argument $argument
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $user.Name
$trigger.Delay = 'PT30S'
$principal = New-ScheduledTaskPrincipal -UserId $user.Name -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 2)

if ($Action -eq 'Register') {
    $old = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
    if ($old -and $old.Actions[0].Execute -ne $client) {
        Stop-ScheduledTask -InputObject $old -ErrorAction SilentlyContinue
    }
}
try {
    Register-ScheduledTask -TaskName $taskName -Action $taskAction -Trigger $trigger -Principal $principal -Settings $settings -Description 'Opt-in sanitized ActivityWatch bridge' -Force | Out-Null
    if ($Action -eq 'Test') {
        $task = Get-ScheduledTask -TaskName $taskName
        if ($task.Principal.RunLevel -ne 'Limited' -or $task.Triggers[0].Delay -ne 'PT30S' -or $task.Actions[0].Arguments -ne $argument) {
            throw 'Unexpected Scheduled Task configuration.'
        }
    } else {
        Start-ScheduledTask -TaskName $taskName
    }
} finally {
    if ($Action -eq 'Test') {
        Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
    }
}
