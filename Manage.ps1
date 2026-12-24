param([ValidateSet('Check','Setup','Install','Status','Remove','Review','ApplyPreferences','ResetPreferences')][string]$Action='Check',[guid]$Worker,[ValidateRange(1,366)][int]$Days=7)
$ErrorActionPreference='Stop'
$shellExe=Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
if(!$Worker){
    if($Action -eq 'Setup'){
        & $PSCommandPath -Action Check
        if($LASTEXITCODE -ne 0){exit 1}
        Write-Output 'Use a trusted PC. Other local programs could control the open app via the debug port. The first eligible account is bound for predictions.'
        $answer=Read-Host 'Install for this Windows user? Adds a Start shortcut, enables local debugging on 127.0.0.1:19227 and saves drafts, interactions and related messages locally across chats. Uses your signed-in account for predictions and may consume usage. Type YES'
        if($answer -ne 'YES'){return}
        $Action='Install'
    }
    # Keep the app's redirected LocalAppData out of setup and diagnostics.
    $ticket=[guid]::NewGuid()
    $receipt=Join-Path $PSScriptRoot "operation-$ticket.json"
    $cmd='"'+$shellExe+'" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "'+$PSCommandPath+'" -Action '+$Action+' -Worker '+$ticket
    $cmd+=' -Days '+$Days
    $startup=New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ShowWindow=[uint16]0}
    try {
        $job=Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{CommandLine=$cmd;ProcessStartupInformation=$startup}
        if($job.ReturnValue -ne 0){throw "Windows code $($job.ReturnValue)"}
    } catch {
        throw "Windows could not start the local check. Confirm local command approval and device policy with IT. Do not change security settings. Details: $($_.Exception.Message)"
    }
    $deadline=(Get-Date).AddSeconds(70)
    while(!(Test-Path -LiteralPath $receipt)){
        if((Get-Date) -gt $deadline){throw "Operation unconfirmed. Inspect process $($job.ProcessId) before retrying."}
        Start-Sleep -Milliseconds 250
    }
    $result=Get-Content -LiteralPath $receipt -Raw | ConvertFrom-Json
    Remove-Item -LiteralPath $receipt
    $result | ConvertTo-Json -Depth 6
    if(!$result.success){exit 1}
    if($Action -eq 'Install'){
        Write-Output 'Save work, fully quit ChatGPT from the tray by the clock, then search Start for ChatGPT with Prompt Predictor.'
        Write-Output "Return to this chat or open this local project in Codex and ask Verify my predictions: $PSScriptRoot"
    }
    exit 0
}
$receipt=Join-Path $PSScriptRoot "operation-$Worker.json"
try {
    if([Environment]::OSVersion.Version.Build -lt 22000){throw 'Windows 11 required'}
    $package=Get-AppxPackage -Name OpenAI.Codex | Sort-Object Version -Descending | Select-Object -First 1
    if(!$package){throw 'Install the Windows ChatGPT app with Codex first'}
    $node=Join-Path $package.InstallLocation 'app\resources\cua_node\bin\node.exe'
    if(!(Test-Path -LiteralPath $node)){throw 'Bundled Node runtime unavailable'}
    $runtime=Join-Path $env:LOCALAPPDATA 'GreyPredictionComposer'
    $destination=Join-Path $runtime 'app'
    $launcher=Join-Path $destination 'maintenance\Recorder.ps1'
    $link=Join-Path ([Environment]::GetFolderPath('Programs')) 'ChatGPT with Prompt Predictor.lnk'
    $arguments='-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "'+$launcher+'" -Action Launch'
    $shell=New-Object -ComObject WScript.Shell
    $hasLink=Test-Path -LiteralPath $link
    if($hasLink){
        $existing=$shell.CreateShortcut($link)
        if($existing.TargetPath -ne $shellExe -or $existing.Arguments -cne $arguments -or !(Test-Path -LiteralPath (Join-Path $runtime 'team-install.json'))){
            throw 'Shortcut ownership conflict. Existing shortcut preserved.'
        }
    }
    if($Action -in 'Check','Install'){
        if($env:CODEX_HOME -and [IO.Path]::GetFullPath($env:CODEX_HOME).TrimEnd('\') -ne (Join-Path $env:USERPROFILE '.codex')){throw 'Custom CODEX_HOME unsupported'}
        if(!(Test-Path -LiteralPath (Join-Path $env:USERPROFILE '.codex\thread_history_1.sqlite'))){throw 'Sign in and open a local Codex chat first. Default history required.'}
        if(Test-Path -LiteralPath (Join-Path $env:LOCALAPPDATA 'PromptPredictorPrototype')){throw 'Previous pilot found. Preserve it and use its original instructions.'}
        if(!(Test-Path -LiteralPath $runtime) -and [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners().Port -contains 19227){throw 'Another service uses 19227'}
    }
    if($Action -eq 'Remove' -and (Get-Process -Name ChatGPT -ErrorAction SilentlyContinue)){throw 'Save work and fully quit ChatGPT before removing from a separate PowerShell window.'}
    $entry=Join-Path $PSScriptRoot 'maintenance\team.mjs'
    function Invoke-TeamManager([string]$Mode){
        $output=& $node --no-warnings $entry $Mode $package.InstallLocation ([string]$package.Version) $Days 2>&1
        if(!$output){throw 'No result from the bundled runtime'}
        $report=$output | ConvertFrom-Json
        if($report.error){throw $report.error}
        if($LASTEXITCODE -ne 0 -or !$report.installation){throw 'Unexpected result from the bundled runtime'}
        return $report
    }
    $info=Invoke-TeamManager $Action
    if($Action -eq 'Check' -and $info.installation -eq 'removed'){throw 'Removed installation with retained data. No automatic reinstallation.'}
    if($Action -eq 'Install' -and !$hasLink){
        if(Test-Path -LiteralPath $link){throw 'Shortcut appeared during installation. Run Check.'}
        $new=$shell.CreateShortcut($link)
        $new.TargetPath=$shellExe
        $new.Arguments=$arguments
        $new.WorkingDirectory=$destination
        $new.Description='Launch ChatGPT with local Prompt Predictor'
        $new.IconLocation=(Join-Path $package.InstallLocation 'app\ChatGPT.exe')+',0'
        $new.Save()
        $saved=$shell.CreateShortcut($link)
        if($saved.TargetPath -ne $shellExe -or $saved.Arguments -cne $arguments){throw 'Shortcut verification failed'}
    }
    if($Action -eq 'Remove' -and $hasLink){Remove-Item -LiteralPath $link}
    $result=@{success=$true;action=$Action;result=$info;shortcut=(Test-Path -LiteralPath $link)}
} catch {
    $result=@{success=$false;action=$Action;error=$_.Exception.Message}
}
$result | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath "$receipt.tmp" -Encoding UTF8
Move-Item -LiteralPath "$receipt.tmp" -Destination $receipt
