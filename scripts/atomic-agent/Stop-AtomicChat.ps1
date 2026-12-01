[CmdletBinding(SupportsShouldProcess = $true, ConfirmImpact = "Medium")]
param(
  [string]$AtomicChatRoot = "D:\tools\Atomic Chat",
  [string]$AtomicDataRoot = "D:\tools\atomicdata",
  [ValidateRange(1, 60)][int]$GraceSeconds = 12
)

$ErrorActionPreference = "Stop"
$script:chatRoot = [IO.Path]::GetFullPath($AtomicChatRoot).TrimEnd('\')
$script:dataRoot = [IO.Path]::GetFullPath($AtomicDataRoot).TrimEnd('\')

function Get-AtomicChatTargets {
  $rows = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue)
  foreach ($p in $rows) {
    $exe = [string]$p.ExecutablePath
    $cmd = [string]$p.CommandLine
    $isDesktop = $p.Name -ieq "Atomic-Chat.exe" -and $exe.StartsWith($script:chatRoot, [StringComparison]::OrdinalIgnoreCase)
    $isCore = $p.Name -ieq "atomic-chat-app-core.exe" -and $exe.StartsWith($script:chatRoot, [StringComparison]::OrdinalIgnoreCase)
    $modelRoot = Join-Path $script:dataRoot "llamacpp\models\AtomicChat\"
    $isChatModel = $p.Name -ieq "llama-server.exe" -and $cmd.IndexOf($modelRoot, [StringComparison]::OrdinalIgnoreCase) -ge 0
    if ($isDesktop -or $isCore -or $isChatModel) {
      [pscustomobject]@{ PID = [int]$p.ProcessId; Name = $p.Name; ExecutablePath = $exe; Kind = $(if ($isDesktop) { "desktop" } elseif ($isCore) { "core" } else { "Atomic Chat model backend" }) }
    }
  }
}

Write-Warning "Stopping Atomic Chat will interrupt its active model requests. This script will not stop Atomic Agent, Laya, embedding servers, or other llama-server models."
$targets = @(Get-AtomicChatTargets)
if ($targets.Count -eq 0) { Write-Host "No Atomic Chat desktop/core/model processes found under the configured install paths." }
else { $targets | ForEach-Object { Write-Host "Found $($_.Kind): $($_.Name), PID $($_.PID)" } }

# Ask the desktop app to exit first; its core may close its model backend cleanly.
foreach ($target in @($targets | Where-Object Kind -eq "desktop")) {
  if ($PSCmdlet.ShouldProcess("$($target.Name) PID $($target.PID)", "Request graceful Atomic Chat shutdown")) {
    try {
      $process = Get-Process -Id $target.PID -ErrorAction Stop
      if ($process.MainWindowHandle -ne 0) { $null = $process.CloseMainWindow() }
    } catch {}
  }
}
if (@($targets | Where-Object Kind -eq "desktop").Count -gt 0 -and -not $WhatIfPreference) { Start-Sleep -Seconds $GraceSeconds }

# Re-enumerate in case the app already shut its core/backend down.
$targets = @(Get-AtomicChatTargets)
foreach ($target in @($targets | Sort-Object @{Expression={ if ($_.Kind -eq "desktop") { 0 } elseif ($_.Kind -eq "core") { 1 } else { 2 } }})) {
  if ($PSCmdlet.ShouldProcess("$($target.Name) PID $($target.PID)", "Stop exact Atomic Chat process")) {
    try { Stop-Process -Id $target.PID -Force -ErrorAction Stop; Write-Host "Stop requested for $($target.Name) PID $($target.PID)." }
    catch { Write-Warning "Could not stop PID $($target.PID): $($_.Exception.GetType().Name)" }
  }
}
if ($WhatIfPreference) {
  $previewPorts = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -eq 1337 -or ($targets.PID -contains $_.OwningProcess) })
  foreach ($listener in $previewPorts) {
    $owner = Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)" -ErrorAction SilentlyContinue
    Write-Host "Preview listener: $($listener.LocalAddress):$($listener.LocalPort), PID $($listener.OwningProcess), process $($owner.Name)"
  }
  Write-Host "WhatIf preview complete. No processes were stopped."
  exit 0
}
Start-Sleep -Seconds 2

$remaining = @(Get-AtomicChatTargets)
if ($remaining.Count -eq 0) { Write-Host "Atomic Chat target processes: stopped." }
else { foreach ($p in $remaining) { Write-Warning "Still running: $($p.Kind), PID $($p.PID), $($p.ExecutablePath)" } }

$portOwners = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -eq 1337 -or ($remaining.PID -contains $_.OwningProcess) } | ForEach-Object {
  $owner = Get-CimInstance Win32_Process -Filter "ProcessId=$($_.OwningProcess)" -ErrorAction SilentlyContinue
  [pscustomobject]@{ Address = $_.LocalAddress; Port = $_.LocalPort; PID = $_.OwningProcess; Process = $owner.Name }
})
if ($portOwners.Count -eq 0) { Write-Host "Atomic Chat API port 1337 and remaining target listeners: clear." }
else {
  foreach ($listener in $portOwners) {
    $matchedTarget = $remaining.PID -contains $listener.PID
    if ($matchedTarget) { Write-Warning "Atomic Chat listener remains: $($listener.Address):$($listener.Port), PID $($listener.PID), process $($listener.Process)." }
    else { Write-Warning "Non-target listener on relevant port: $($listener.Address):$($listener.Port), PID $($listener.PID), process $($listener.Process). It was not stopped." }
  }
}

if ($remaining.Count -gt 0 -or @($portOwners | Where-Object Port -eq 1337).Count -gt 0) { exit 2 }
