[CmdletBinding()]
param(
  [ValidateRange(1, 60)][int]$GraceSeconds = 8
)

$ErrorActionPreference = "Stop"
$statePath = Join-Path $env:LOCALAPPDATA "atomic-agent\mmss-agent-stack-state.json"

function Get-ProcessSnapshot {
  @(Get-CimInstance Win32_Process -ErrorAction Stop | ForEach-Object {
    [pscustomobject]@{
      PID = [int]$_.ProcessId
      ParentPID = [int]$_.ParentProcessId
      Name = [string]$_.Name
      Path = [string]$_.ExecutablePath
      Created = if ($_.CreationDate) { $_.CreationDate.ToUniversalTime().ToString('o') } else { '' }
      CommandLine = [string]$_.CommandLine
    }
  })
}

function Test-Identity($Identity, $Processes) {
  if (-not $Identity -or -not $Identity.pid -or [string]::IsNullOrWhiteSpace([string]$Identity.path) -or [string]::IsNullOrWhiteSpace([string]$Identity.created)) { return $false }
  $current = $Processes | Where-Object PID -eq ([int]$Identity.pid) | Select-Object -First 1
  if (-not $current) { return $false }
  return ([string]::Equals([IO.Path]::GetFullPath([string]$current.Path), [IO.Path]::GetFullPath([string]$Identity.path), [StringComparison]::OrdinalIgnoreCase) -and $current.Created -eq [string]$Identity.created)
}

function Get-CurrentDescendants([int]$RootPID, $Processes) {
  $found = [System.Collections.Generic.List[object]]::new()
  $pending = [System.Collections.Generic.Queue[int]]::new()
  $seen = [System.Collections.Generic.HashSet[int]]::new()
  foreach ($process in $Processes) { if ($process.ParentPID -eq $RootPID) { $pending.Enqueue($process.PID) } }
  while ($pending.Count -gt 0) {
    $processId = $pending.Dequeue()
    if (-not $seen.Add($processId)) { continue }
    $process = $Processes | Where-Object PID -eq $processId | Select-Object -First 1
    if (-not $process) { continue }
    $found.Add($process)
    foreach ($child in $Processes) { if ($child.ParentPID -eq $processId) { $pending.Enqueue($child.PID) } }
  }
  return @($found)
}

function Stop-VerifiedProcess($Identity, $ExpectedName, $ExpectedCommandPattern = $null) {
  $processes = Get-ProcessSnapshot
  if (-not (Test-Identity $Identity $processes)) { return $true }
  $current = $processes | Where-Object PID -eq ([int]$Identity.pid) | Select-Object -First 1
  if ($ExpectedName -and $current.Name -ine $ExpectedName) {
    Write-Warning "Recorded PID $($Identity.pid) now has an unexpected process name; left untouched."
    return $false
  }
  if ($ExpectedCommandPattern -and $current.CommandLine -notmatch $ExpectedCommandPattern) {
    Write-Warning "Recorded PID $($Identity.pid) no longer matches the expected command; left untouched."
    return $false
  }
  if (-not (Test-Identity $Identity (Get-ProcessSnapshot))) { return $true }
  try {
    Stop-Process -Id ([int]$Identity.pid) -Force -ErrorAction Stop
    Write-Host "Stopped profile-owned $($current.Name), PID $($current.PID)."
  } catch {
    Write-Warning "Could not stop verified PID $($Identity.pid): $($_.Exception.GetType().Name)"
    return $false
  }
  Start-Sleep -Milliseconds 400
  return -not (Test-Identity $Identity (Get-ProcessSnapshot))
}

if (-not (Test-Path -LiteralPath $statePath -PathType Leaf)) {
  Write-Host "No Agent profile ownership record. No Atomic Agent, Atomic Chat, or model process was stopped."
  exit 0
}
try { $state = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json }
catch { throw "Agent profile ownership record is unreadable; refusing to stop processes by name. Path: $statePath" }
if ($state.schema -ne "mmss-atomic-agent-profile-v1") { throw "Unrecognized Agent profile ownership record; refusing to stop processes. Path: $statePath" }

$allStopped = $true
if ($state.agent) {
  $agentPort = [int]$state.agentPort
  $agentPattern = '\bserve\b.*--port\s+' + $agentPort + '(?:\s|$)'
  if (-not (Stop-VerifiedProcess $state.agent "atomic-agent.exe" $agentPattern)) { $allStopped = $false }
} else {
  Write-Host "No Atomic Agent server was started by this profile (it may have been pre-existing)."
}

if ($state.ownsChat -eq $true -and $state.chatRoot) {
  $processes = Get-ProcessSnapshot
  if (Test-Identity $state.chatRoot $processes) {
    $rootProcess = $processes | Where-Object PID -eq ([int]$state.chatRoot.pid) | Select-Object -First 1
    if ($rootProcess.Name -ine "Atomic-Chat.exe") {
      Write-Warning "Recorded Atomic Chat PID no longer has the expected name; leaving the process tree untouched."
      $allStopped = $false
    } else {
      try {
        $gui = Get-Process -Id ([int]$rootProcess.PID) -ErrorAction Stop
        if ($gui.MainWindowHandle -ne 0) { $null = $gui.CloseMainWindow() }
        Write-Host "Requested graceful close for profile-owned Atomic Chat, PID $($rootProcess.PID)."
      } catch { Write-Host "Atomic Chat window was already closed; checking its recorded process tree." }
      Start-Sleep -Seconds $GraceSeconds
    }

    # Capture any still-attached descendants before stopping anything. This
    # includes the configured Decision llama-server even when its model files
    # live outside the Atomic Chat install directory.
    $processes = Get-ProcessSnapshot
    $currentChildren = @(Get-CurrentDescendants ([int]$state.chatRoot.pid) $processes | ForEach-Object {
      [ordered]@{ pid = $_.PID; path = $_.Path; created = $_.Created }
    })
    $known = @($state.chatTree | Where-Object { $_ }) + $currentChildren
    $unique = @{}
    foreach ($identity in $known) { if ($identity.pid) { $unique[[string]$identity.pid] = $identity } }
    foreach ($identity in @($unique.Values | Sort-Object { [int]$_.pid } -Descending)) {
      if (-not (Stop-VerifiedProcess $identity $null)) { $allStopped = $false }
    }
    if (-not (Stop-VerifiedProcess $state.chatRoot "Atomic-Chat.exe")) { $allStopped = $false }
  } else {
    Write-Host "Profile-owned Atomic Chat desktop is already closed; checking its saved child identities."
    foreach ($identity in @($state.chatTree | Where-Object { $_ } | Sort-Object { [int]$_.pid } -Descending)) {
      if (-not (Stop-VerifiedProcess $identity $null)) { $allStopped = $false }
    }
  }
} elseif ($state.ownsChat -eq $true) {
  Write-Warning "Profile claimed Atomic Chat ownership but has no verified desktop identity; no Chat process was targeted."
  $allStopped = $false
} else {
  Write-Host "Atomic Chat was pre-existing or not started by this profile; it and its models were left untouched."
}

$remaining = Get-ProcessSnapshot
$liveIdentities = @()
if ($state.agent -and (Test-Identity $state.agent $remaining)) { $liveIdentities += "Atomic Agent PID $($state.agent.pid)" }
if ($state.ownsChat -eq $true) {
  foreach ($identity in @($state.chatRoot, $state.chatTree | Where-Object { $_ })) {
    if ($identity -and (Test-Identity $identity $remaining)) { $liveIdentities += "PID $($identity.pid)" }
  }
}
if ($liveIdentities.Count -gt 0) {
  Write-Warning "Still running from this profile: $($liveIdentities -join ', '). Ownership record retained for another safe stop attempt."
  exit 2
}
if (-not $allStopped) {
  Write-Warning "At least one recorded process could not be verified as stopped. Ownership record retained: $statePath"
  exit 2
}
Remove-Item -LiteralPath $statePath -Force
Write-Host "Agent profile stopped. Pre-existing processes were left running. Removed ownership record: $statePath"
