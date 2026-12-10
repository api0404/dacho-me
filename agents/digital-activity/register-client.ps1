param([Parameter(Mandatory)][ValidateSet('Protect','Register','Start','Stop','Status','Remove','Test','TestProtect')][string]$Action)
$ErrorActionPreference = 'Stop'
$user = [System.Security.Principal.WindowsIdentity]::GetCurrent()
$taskName = 'dacho.me Digital Activity ' + $user.User.Value
$root = Join-Path $env:LOCALAPPDATA 'dacho-me\digital-activity'
$client = Join-Path $root 'DachoActivity.exe'

function Protect-Directory($path) {
    New-Item -ItemType Directory -Force $path | Out-Null
    $item = Get-Item -LiteralPath $path -Force
    if ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) {
        throw 'Local client directory must not be a junction or symbolic link.'
    }

    # Edit the existing DACL only. Reassigning ownership with SetOwner can
    # require privileges which are unavailable to a filtered Windows token.
    $acl = [System.IO.Directory]::GetAccessControl($path)
    $owner = $acl.GetOwner([System.Security.Principal.SecurityIdentifier])
    $rules = @($acl.GetAccessRules($true,$true,[System.Security.Principal.SecurityIdentifier]))
    $alreadyPrivate = $acl.AreAccessRulesProtected -and $rules.Count -eq 1 -and
        $rules[0].IdentityReference -eq $user.User -and
        $rules[0].AccessControlType -eq 'Allow' -and
        $rules[0].FileSystemRights -eq [System.Security.AccessControl.FileSystemRights]::FullControl -and
        $rules[0].InheritanceFlags -eq [System.Security.AccessControl.InheritanceFlags]'ContainerInherit,ObjectInherit' -and
        $rules[0].PropagationFlags -eq 'None'
    if ($alreadyPrivate) { return }

    $acl.SetAccessRuleProtection($true,$false)
    foreach ($existing in @($acl.GetAccessRules($true,$false,[System.Security.Principal.SecurityIdentifier]))) {
        $acl.RemoveAccessRuleSpecific($existing)
    }
    $rule = New-Object System.Security.AccessControl.FileSystemAccessRule($user.User,'FullControl','ContainerInherit,ObjectInherit','None','Allow')
    $acl.AddAccessRule($rule)
    [System.IO.Directory]::SetAccessControl($path, $acl)
    $after = [System.IO.Directory]::GetAccessControl($path)
    $verified = @($after.GetAccessRules($true,$true,[System.Security.Principal.SecurityIdentifier]))
    if ($after.GetOwner([System.Security.Principal.SecurityIdentifier]) -ne $owner -or
        !$after.AreAccessRulesProtected -or $verified.Count -ne 1 -or
        $verified[0].IdentityReference -ne $user.User -or
        $verified[0].AccessControlType -ne 'Allow' -or
        $verified[0].FileSystemRights -ne [System.Security.AccessControl.FileSystemRights]::FullControl) {
        throw 'Could not verify private local storage permissions.'
    }
}

if ($Action -eq 'Protect') {
    Protect-Directory $root
    exit
}

if ($Action -eq 'TestProtect') {
    $testRoot = Join-Path $env:LOCALAPPDATA ('dacho-me-acl-test-' + [Guid]::NewGuid().ToString())
    try {
        New-Item -ItemType Directory -Path $testRoot | Out-Null
        $before = ([System.IO.Directory]::GetAccessControl($testRoot)).GetOwner([System.Security.Principal.SecurityIdentifier])
        Protect-Directory $testRoot
        Protect-Directory $testRoot
        if (([System.IO.Directory]::GetAccessControl($testRoot)).GetOwner([System.Security.Principal.SecurityIdentifier]) -ne $before) {
            throw 'Protect changed directory ownership.'
        }
        Set-Content -LiteralPath (Join-Path $testRoot 'probe.txt') -Value 'test'
    } finally {
        Remove-Item -LiteralPath $testRoot -Recurse -Force -ErrorAction SilentlyContinue
    }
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
