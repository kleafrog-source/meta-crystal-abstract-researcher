[CmdletBinding()]
param(
  [ValidateRange(30, 1800)][int]$TimeoutSeconds = 180,
  [string]$AtomicChatExe = "D:\tools\Atomic Chat\Atomic-Chat.exe"
)

$ErrorActionPreference = "Stop"
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$envFile = Join-Path $projectRoot ".env.local"
$agentStartScript = Join-Path $PSScriptRoot "Start-MMSSAtomicAgent.ps1"
$statePath = Join-Path $env:LOCALAPPDATA "atomic-agent\mmss-agent-stack-state.json"
$agentExe = Join-Path $env:LOCALAPPDATA "atomic-agent\atomic-agent.exe"

function Read-EnvValue([string]$Path, [string]$Name) {
  if (-not (Test-Path -LiteralPath $Path)) { return $null }
  foreach ($line in Get-Content -LiteralPath $Path) {
    if ($line -match "^\s*(?:export\s+)?$([regex]::Escape($Name))\s*=\s*(.*?)\s*$") {
      $value = $Matches[1].Trim()
      if ($value.Length -ge 2 -and (($value.StartsWith('"') -and $value.EndsWith('"')) -or ($value.StartsWith("'") -and $value.EndsWith("'")))) {
        $value = $value.Substring(1, $value.Length - 2)
      }
      return $value
    }
  }
  return $null
}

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

function Get-Identity($Process) {
  if (-not $Process -or [string]::IsNullOrWhiteSpace([string]$Process.Path) -or [string]::IsNullOrWhiteSpace([string]$Process.Created)) {
    throw "Windows did not provide a complete process identity; refusing to record an unsafe ownership claim."
  }
  return [ordered]@{ pid = [int]$Process.PID; path = [string]$Process.Path; created = [string]$Process.Created }
}

function Get-Descendants([int]$RootPID, $Processes) {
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

function Save-ProfileState($State) {
  $parent = Split-Path -Parent $statePath
  if (-not (Test-Path -LiteralPath $parent)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
  $temporary = "$statePath.$PID.tmp"
  $json = $State | ConvertTo-Json -Depth 8
  Set-Content -LiteralPath $temporary -Value $json -Encoding UTF8
  Move-Item -LiteralPath $temporary -Destination $statePath -Force
}

function Get-AtomicChatProcess([string]$ExpectedPath) {
  $expected = [IO.Path]::GetFullPath($ExpectedPath)
  $named = @(Get-CimInstance Win32_Process -Filter "Name='Atomic-Chat.exe'" -ErrorAction SilentlyContinue)
  foreach ($process in $named) {
    if ([string]::IsNullOrWhiteSpace([string]$process.ExecutablePath)) {
      throw "Atomic-Chat.exe is already running, but Windows did not provide its executable path. No second instance was started."
    }
    if ([string]::Equals([IO.Path]::GetFullPath([string]$process.ExecutablePath), $expected, [StringComparison]::OrdinalIgnoreCase)) { return $process }
    throw "Another Atomic-Chat.exe is running from a different path. No second instance was started."
  }
  return $null
}

function Get-ReadyDecisionPort([string]$ModelId) {
  $aliasPattern = '(?<!\S)-a\s+' + [regex]::Escape($ModelId) + '(?:\s|$)'
  $servers = @(Get-CimInstance Win32_Process -Filter "Name='llama-server.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -match $aliasPattern -and $_.CommandLine -match '--port\s+(\d+)' })
  foreach ($server in $servers) {
    if ($server.CommandLine -notmatch '--port\s+(\d+)') { continue }
    $port = [int]$Matches[1]
    try {
      $health = Invoke-RestMethod -Uri "http://127.0.0.1:$port/health" -TimeoutSec 3
      if ($health.status -eq "ok") { return $port }
    } catch {}
  }
  return $null
}

if (Test-Path -LiteralPath $statePath) {
  throw "An Agent profile ownership record already exists at $statePath. Run Stop-MMSSAtomicAgentStack.ps1 first; it will only stop processes recorded by this profile."
}
if (-not (Test-Path -LiteralPath $AtomicChatExe -PathType Leaf)) { throw "Atomic Chat executable not found: $AtomicChatExe" }
if (-not (Test-Path -LiteralPath $agentStartScript -PathType Leaf)) { throw "Atomic Agent starter not found: $agentStartScript" }
if (-not (Test-Path -LiteralPath $agentExe -PathType Leaf)) { throw "Atomic Agent executable not found: $agentExe" }

$coreSettingsPath = Read-EnvValue $envFile "ATOMIC_CORE_SETTINGS_PATH"
if ([string]::IsNullOrWhiteSpace($coreSettingsPath)) { $coreSettingsPath = "D:\tools\atomicdata\atomic-core\settings.json" }
if (-not (Test-Path -LiteralPath $coreSettingsPath -PathType Leaf)) { throw "Atomic Chat settings file was not found at the configured local path." }
$coreSettings = Get-Content -LiteralPath $coreSettingsPath -Raw | ConvertFrom-Json
$decision = $coreSettings.decision
if ($decision.enabled -ne $true -or [string]::IsNullOrWhiteSpace([string]$decision.model_id)) { throw "Atomic Chat Decision is not enabled or has no model configured." }
$decisionModelId = [string]$decision.model_id

$appBaseUrl = Read-EnvValue $envFile "MMSS_APP_BASE_URL"
if ([string]::IsNullOrWhiteSpace($appBaseUrl)) { $appBaseUrl = "http://127.0.0.1:3000" }
try { $appUri = [Uri]$appBaseUrl } catch { throw "MMSS_APP_BASE_URL is not a valid URL." }
if ($appUri.Scheme -notin @("http", "https") -or $appUri.Host -notin @("127.0.0.1", "localhost", "[::1]") -or $appUri.AbsolutePath -notin @("/", "") -or $appUri.Query -or $appUri.Fragment -or $appUri.UserInfo) {
  throw "MMSS_APP_BASE_URL must be a loopback URL without credentials, path, query, or fragment."
}
$appBaseUrl = $appUri.GetLeftPart([UriPartial]::Authority).TrimEnd("/")

$profileState = [ordered]@{
  schema = "mmss-atomic-agent-profile-v1"
  createdUtc = [DateTime]::UtcNow.ToString('o')
  ownsChat = $false
  chatRoot = $null
  chatTree = @()
  agent = $null
}
$chatProcess = Get-AtomicChatProcess $AtomicChatExe
if ($chatProcess) {
  Write-Host "Atomic Chat is already running (PID $($chatProcess.ProcessId)); this profile will leave it open when stopped."
} else {
  $chatRoot = Split-Path -Parent ([IO.Path]::GetFullPath($AtomicChatExe))
  $startedChat = Start-Process -FilePath ([IO.Path]::GetFullPath($AtomicChatExe)) -WorkingDirectory $chatRoot -PassThru
  $profileState.ownsChat = $true
  $chatProcess = Get-CimInstance Win32_Process -Filter "ProcessId=$($startedChat.Id)" -ErrorAction Stop
  if (-not $chatProcess -or -not [string]::Equals([IO.Path]::GetFullPath([string]$chatProcess.ExecutablePath), [IO.Path]::GetFullPath($AtomicChatExe), [StringComparison]::OrdinalIgnoreCase)) {
    throw "Could not verify the newly launched Atomic Chat process path; refusing to claim ownership."
  }
  $profileState.chatRoot = Get-Identity ([pscustomobject]@{ PID = [int]$chatProcess.ProcessId; Path = [string]$chatProcess.ExecutablePath; Created = $chatProcess.CreationDate.ToUniversalTime().ToString('o') })
  Save-ProfileState $profileState
  Write-Host "Started Atomic Chat (PID $($chatProcess.ProcessId)); ownership saved."
}
if (-not (Test-Path -LiteralPath $statePath)) { Save-ProfileState $profileState }

$deadline = (Get-Date).AddSeconds($TimeoutSeconds)
$lastState = "Waiting for MMSS and Atomic Chat Decision readiness."
$readyPort = $null
Write-Host "Waiting up to $TimeoutSeconds seconds for MMSS and the configured Decision model."
while ((Get-Date) -lt $deadline) {
  try {
    $null = Invoke-RestMethod -Uri "$appBaseUrl/api/settings" -TimeoutSec 4
    $readyPort = Get-ReadyDecisionPort $decisionModelId
    if ($readyPort) { break }
    $lastState = "MMSS is reachable; the configured Decision model server is not healthy yet."
  } catch { $lastState = "MMSS settings endpoint is not reachable yet." }
  Start-Sleep -Seconds 3
}

if (-not $readyPort) {
  if ($profileState.ownsChat) {
    $current = Get-ProcessSnapshot
    $profileState.chatTree = @(Get-Descendants ([int]$chatProcess.ProcessId) $current | Where-Object { $_.Path -and $_.Created } | ForEach-Object { Get-Identity $_ })
    Save-ProfileState $profileState
  }
  throw "$lastState Start the configured Decision model in Atomic Chat (if it did not start automatically), then rerun this script. Use Stop-MMSSAtomicAgentStack.ps1 to close anything this profile started."
}

if ($profileState.ownsChat) {
  $current = Get-ProcessSnapshot
  $profileState.chatTree = @(Get-Descendants ([int]$chatProcess.ProcessId) $current | Where-Object { $_.Path -and $_.Created } | ForEach-Object { Get-Identity $_ })
  Save-ProfileState $profileState
}
Write-Host "Decision model health passed on 127.0.0.1:$readyPort. Running the existing Atomic Agent preflight and starter."

$agentBase = Read-EnvValue $envFile "ATOMIC_AGENT_BASE_URL"
if ([string]::IsNullOrWhiteSpace($agentBase)) { $agentBase = "http://127.0.0.1:8787" }
try { $agentUri = [Uri]$agentBase } catch { throw "ATOMIC_AGENT_BASE_URL is not a valid URL." }
if ($agentUri.Scheme -ne "http" -or $agentUri.Host -notin @("127.0.0.1", "localhost", "[::1]")) { throw "Atomic Agent endpoint must be loopback HTTP." }
$agentPort = $agentUri.Port
$before = Get-ProcessSnapshot
$beforeAgentPids = @($before | Where-Object { $_.Name -ieq "atomic-agent.exe" } | ForEach-Object { $_.PID })
$powershellExe = Join-Path $PSHOME "powershell.exe"
$child = Start-Process -FilePath $powershellExe -ArgumentList @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "`"$agentStartScript`"") -PassThru -Wait -WindowStyle Hidden
$after = Get-ProcessSnapshot
$servePattern = '\bserve\b.*--port\s+' + $agentPort + '(?:\s|$)'
$newAgent = @($after | Where-Object { $_.Name -ieq "atomic-agent.exe" -and $_.Path -ieq $agentExe -and $_.CommandLine -match $servePattern -and $_.PID -notin $beforeAgentPids })
if ($newAgent.Count -gt 1) { throw "More than one newly created Atomic Agent serve process matched the configured endpoint; ownership is ambiguous and no process was claimed." }
if ($newAgent.Count -eq 1) {
  $profileState.agent = Get-Identity $newAgent[0]
  $profileState.agentPort = $agentPort
}
if ($profileState.ownsChat) { $profileState.chatTree = @(Get-Descendants ([int]$chatProcess.ProcessId) $after | Where-Object { $_.Path -and $_.Created } | ForEach-Object { Get-Identity $_ }) }
Save-ProfileState $profileState

if ($child.ExitCode -ne 0) { throw "Atomic Agent starter failed with exit code $($child.ExitCode). Ownership was saved for safe cleanup. Run Stop-MMSSAtomicAgentStack.ps1." }
try {
  $health = Invoke-RestMethod -Uri "$($agentUri.GetLeftPart([UriPartial]::Authority).TrimEnd('/'))/health" -TimeoutSec 5
  if ($health.status -notin @("ok", "degraded")) { throw "Unexpected health state '$($health.status)'." }
} catch { throw "Atomic Agent process starter returned success, but the configured health endpoint did not pass. Ownership was saved for safe cleanup. Run Stop-MMSSAtomicAgentStack.ps1." }

Write-Host "Atomic Chat Decision model health passed on 127.0.0.1:$readyPort."
Write-Host "Atomic Agent health passed at 127.0.0.1:$agentPort ($($health.status))."
Write-Host "Profile ownership record: $statePath"
if (-not $profileState.ownsChat) { Write-Host "Atomic Chat was pre-existing and will remain open when the Agent profile is stopped." }
