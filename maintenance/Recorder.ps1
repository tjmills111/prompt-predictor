param([ValidateSet('Start','Run','Stop','Status','Launch','Export','Reconnect','DeliveryNotice','BypassNotice','ReviewNotice')][string]$Action='Status',[string]$LaunchVersion='')
$ErrorActionPreference='Stop'
$source=Split-Path -Parent $PSScriptRoot
$package=Get-AppxPackage -Name OpenAI.Codex | Sort-Object Version -Descending | Select-Object -First 1
if(!$package){throw 'Install the ChatGPT desktop app with Codex first'}
$node=Join-Path $package.InstallLocation 'app\resources\cua_node\bin\node.exe'
$env:COMPOSER_RECORDER_HOME=$null
$env:COMPOSER_RECORDER_ENDPOINT=$null
$entry=Join-Path $source 'recorder\recorder.mjs'
$runtime=Join-Path $env:LOCALAPPDATA 'GreyPredictionComposer\capture'
if(!(Test-Path -LiteralPath $node)){throw 'Bundled Node runtime unavailable'}
if($Action -in 'Launch','Run'){
  & $node --no-warnings (Join-Path $PSScriptRoot 'team.mjs') VerifyLaunch $package.InstallLocation ([string]$package.Version)
  if($LASTEXITCODE -ne 0){throw 'Check the installed package and app compatibility'}
}
function Invoke-CodexPackageActivation([string]$AppId,[string]$Arguments){
  if(-not ('CodexPackageActivation' -as [type])){
    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
[ComImport, Guid("2e941141-7f97-4756-ba1d-9decde894a3d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ICodexApplicationActivationManager {
  [PreserveSig] int ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string appId, [MarshalAs(UnmanagedType.LPWStr)] string arguments, uint options, out uint processId);
}
public static class CodexPackageActivation {
  public static uint Launch(string appId, string arguments) {
    object manager=Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("45ba127d-10a8-46ea-8ab7-56ea9078943c")));
    try {
      uint pid;
      int result=((ICodexApplicationActivationManager)manager).ActivateApplication(appId, arguments, 0, out pid);
      Marshal.ThrowExceptionForHR(result);
      return pid;
    } finally { Marshal.FinalReleaseComObject(manager); }
  }
}
"@
  }
  [CodexPackageActivation]::Launch($AppId,$Arguments)
}
function Send-CaptureNotice([string]$Reason){
  # Keep notification work out of the activation mutex, even if Windows blocks toasts.
  if($Action -eq 'Launch'){
    $notice=if($Reason -eq 'bypass'){'BypassNotice'}else{'ReviewNotice'}
    Start-Process powershell.exe -WindowStyle Hidden -ArgumentList @('-NoProfile','-NonInteractive','-WindowStyle','Hidden','-File',('"'+$PSCommandPath+'"'),'-Action',$notice)
    return
  }
  $message=if($Reason -eq 'delivery'){
    'Custom prediction delivery needs attention. ChatGPT may use default drafts. Ask Codex to check Prompt Predictor delivery.'
  }elseif($Reason -eq 'bypass'){
    'ChatGPT opened without tracking. Fully quit and reopen from ChatGPT with Prompt Predictor to resume.'
  }else{
    'Prediction capture or custom delivery may be unavailable. Ask Codex to check Prompt Predictor compatibility.'
  }
  try {
    Add-Content -LiteralPath (Join-Path $runtime 'launch-errors.log') -Value ("{0:o} {1}" -f [datetime]::UtcNow,$message)
  } catch { Write-Warning $_ }
  try {
    [Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime] | Out-Null
    [Windows.Data.Xml.Dom.XmlDocument,Windows.Data.Xml.Dom.XmlDocument,ContentType=WindowsRuntime] | Out-Null
    $xml=New-Object Windows.Data.Xml.Dom.XmlDocument
    $xml.LoadXml('<toast><visual><binding template="ToastGeneric"><text>Prompt Predictor</text><text>'+$message+'</text></binding></visual></toast>')
    $toast=[Windows.UI.Notifications.ToastNotification]::new($xml)
    $notifier=[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('Microsoft.Windows.PowerShell')
    if([string]$notifier.Setting -eq 'Enabled'){
      $notifier.Show($toast)
      return
    }
  } catch { Write-Warning $_ }
  # One bounded warning from a detached worker. Never change global notification settings.
  try {
    $shell=New-Object -ComObject WScript.Shell
    [void]$shell.Popup($message,15,'Prompt Predictor',48)
  } catch { Write-Warning $_ }
}
switch($Action){
 'BypassNotice' { Send-CaptureNotice 'bypass' }
 'ReviewNotice' { Send-CaptureNotice 'review' }
 'DeliveryNotice' { Send-CaptureNotice 'delivery' }
 'Start' {
   $lock=Join-Path $runtime 'recorder.lock'
   if(Test-Path -LiteralPath $lock){
     $owner=Get-Content -LiteralPath $lock -Raw | ConvertFrom-Json
     $process=Get-Process -Id $owner.pid -ErrorAction SilentlyContinue
     if($process -and (-not $owner.startedAt -or -not $process.StartTime -or $process.StartTime.ToUniversalTime() -le ([datetime]$owner.startedAt).ToUniversalTime())){
       if(!$LaunchVersion -or !$owner.appVersion -or $owner.appVersion -eq $LaunchVersion){
         Write-Output "Recorder already running: $($owner.pid)"
         return
       }
       # A new package opened during the previous recorder's disconnect grace period.
       # Let the detached Run process handle it after activation.
     }
   }
   Start-Process powershell.exe -ArgumentList @('-NoProfile','-WindowStyle','Hidden','-ExecutionPolicy','Bypass','-File',('"'+$PSCommandPath+'"'),'-Action','Run') -WindowStyle Hidden
 }
 'Run' {
   New-Item -ItemType Directory -Path $runtime -Force | Out-Null
   $stop=Join-Path $runtime 'stop'
   if(Test-Path -LiteralPath $stop){Remove-Item -LiteralPath $stop}
   $log=Join-Path $runtime 'errors.log'
   if((Test-Path -LiteralPath $log) -and (Get-Item -LiteralPath $log).Length -gt 1048576){Move-Item -LiteralPath $log -Destination (Join-Path $runtime 'errors.previous.log') -Force}
   try {
     $installed=Get-AppxPackage -Name OpenAI.Codex | Sort-Object Version -Descending | Select-Object -First 1
     if(-not $installed){throw 'No installed Codex package found'}
     $lock=Join-Path $runtime 'recorder.lock'
     if(Test-Path -LiteralPath $lock){
       $prior=Get-Content -LiteralPath $lock -Raw | ConvertFrom-Json
       if($prior.appVersion -and $prior.appVersion -ne [string]$installed.Version){
         $oldRecorder=Get-Process -Id $prior.pid -ErrorAction SilentlyContinue
         if($oldRecorder -and $oldRecorder.ProcessName -eq 'node' -and $oldRecorder.StartTime.ToUniversalTime() -le ([datetime]$prior.startedAt).ToUniversalTime()){
           & $node --no-warnings $entry stop | Out-Null
           if(!$oldRecorder.WaitForExit(10000)){throw 'Previous recorder has not released its lock'}
         }
       }
     }
     $archive=Join-Path $installed.InstallLocation 'app\resources\webview.asar'
     & $node --no-warnings $entry run ([string]$installed.Version) $archive 2>> $log
     $result=$LASTEXITCODE
     if($result -ne 0){Send-CaptureNotice 'review'}
     elseif(-not (Test-Path -LiteralPath $stop)){
       # On disconnect the recorder already allowed 45 seconds for updates.
       # Check once at exit. A normal full quit stays silent.
       $roots=Get-CimInstance Win32_Process -Filter "Name='ChatGPT.exe'" | Where-Object { $_.CommandLine -notmatch '--type=' }
       if($roots -and -not ($roots | Where-Object { $_.CommandLine -match 'remote-debugging-port=19227' })){
         Send-CaptureNotice 'bypass'
       }
     }
     exit $result
   } catch {
     Send-CaptureNotice 'review'
     throw
   }

 }
 'Stop' { & $node --no-warnings $entry stop }
 'Status' { & $node --no-warnings $entry status }
 'Reconnect' { & $node --no-warnings $entry reconnect }
 'Export' { & $node --no-warnings $entry export }
 'Launch' {
   $launchMutex=New-Object System.Threading.Mutex($false,'Local\PromptPredictorTeamLaunch')
   $ownsLaunch=$false
   try {
     try { $ownsLaunch=$launchMutex.WaitOne(30000) } catch [System.Threading.AbandonedMutexException] { $ownsLaunch=$true }
     if(-not $ownsLaunch){return}
     $app=Get-AppxPackage -Name OpenAI.Codex | Sort-Object Version -Descending | Select-Object -First 1
     if(-not $app){throw 'ChatGPT package missing'}
     $appId=$app.PackageFamilyName+'!App'
     $running=Get-Process -Name ChatGPT -ErrorAction SilentlyContinue
     $arguments=''
     if($running){
       [void](Invoke-CodexPackageActivation $appId '')
       $flagged=Get-CimInstance Win32_Process -Filter "Name='ChatGPT.exe'" | Where-Object { $_.CommandLine -notmatch '--type=' -and $_.CommandLine -match 'remote-debugging-port=19227' }
       if(!$flagged){Send-CaptureNotice 'bypass'}
       return
     }
     if(-not $running){
       if([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners().Port -contains 19227){throw 'Port 19227 already in use'}
       $arguments='--remote-debugging-address=127.0.0.1 --remote-debugging-port=19227'
     }
     # Delegate focus/tray restore to Windows. Do not hide, kill, or relaunch the app.
     [void](Invoke-CodexPackageActivation $appId $arguments)
     try {
       & $PSCommandPath -Action Start -LaunchVersion ([string]$app.Version)
     } catch {
       Write-Warning $_
       Send-CaptureNotice 'review'
       Add-Content -LiteralPath (Join-Path $runtime 'launch-errors.log') -Value ("{0:o} {1}" -f [datetime]::UtcNow,$_.Exception.Message)
     }
   } finally {
     if($ownsLaunch){$launchMutex.ReleaseMutex()}
     $launchMutex.Dispose()
   }
 }
}
