[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$envFile = Join-Path $projectRoot ".env.local"
$configFile = Join-Path $env:USERPROFILE ".atomic-agent\config.json"
$agentExe = Join-Path $env:LOCALAPPDATA "atomic-agent\atomic-agent.exe"
$stateRoot = Join-Path $env:LOCALAPPDATA "atomic-agent"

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

function Test-AgentEndpoint([string]$BaseUrl, [string]$ApiKey) {
  try {
    $health = Invoke-RestMethod -Uri "$BaseUrl/health" -TimeoutSec 4
    $models = Invoke-RestMethod -Uri "$BaseUrl/v1/models" -TimeoutSec 4
    $headers = @{ Authorization = "Bearer $ApiKey" }
    $null = Invoke-RestMethod -Uri "$BaseUrl/api/capabilities" -Headers $headers -TimeoutSec 5
    return [pscustomobject]@{ Healthy = $true; Health = $health; Models = @($models.data | ForEach-Object { $_.id }) }
  } catch {
    return [pscustomobject]@{ Healthy = $false; Health = $null; Models = @() }
  }
}

function Get-MmssDecisionReadiness([string]$AppBaseUrl) {
  try {
    $settings = Invoke-RestMethod -Uri "$AppBaseUrl/api/settings" -TimeoutSec 8
    $llm = $settings.llm
    if ([string]::IsNullOrWhiteSpace([string]$llm.atomicDecisionBaseUrl) -or [string]::IsNullOrWhiteSpace([string]$llm.atomicDecisionModel)) {
      throw "MMSS has no Decision endpoint or model ID selected."
    }
    $decisionUri = [Uri]$llm.atomicDecisionBaseUrl
    if ($decisionUri.Scheme -notin @("http", "https") -or $decisionUri.Host -notin @("127.0.0.1", "localhost", "[::1]")) {
      throw "MMSS Decision endpoint is not loopback-local."
    }
    $atomicUri = [Uri]$llm.atomicBaseUrl
    if ($atomicUri.Scheme -notin @("http", "https") -or $atomicUri.Host -notin @("127.0.0.1", "localhost", "[::1]")) {
      throw "MMSS Atomic Chat endpoint is not loopback-local."
    }
    $catalogUri = "$AppBaseUrl/api/atomic-chat/models?atomicBaseUrl=$([Uri]::EscapeDataString([string]$llm.atomicBaseUrl))&decisionBaseUrl=$([Uri]::EscapeDataString([string]$llm.atomicDecisionBaseUrl))"
    $catalog = Invoke-RestMethod -Uri $catalogUri -TimeoutSec 20
    if ($catalog.roles.llm.status -in @("unavailable", "auth_required", "unsupported")) {
      throw "Atomic Chat LLM gateway is not ready: $($catalog.roles.llm.message)"
    }
    if ($catalog.roles.decision.status -in @("unavailable", "auth_required", "unsupported")) {
      throw "Decision endpoint is not reachable: $($catalog.roles.decision.message)"
    }
    $coreSettingsPath = Read-EnvValue $envFile "ATOMIC_CORE_SETTINGS_PATH"
    if ([string]::IsNullOrWhiteSpace($coreSettingsPath)) { $coreSettingsPath = "D:\tools\atomicdata\atomic-core\settings.json" }
    if (-not (Test-Path -LiteralPath $coreSettingsPath)) { throw "Atomic Chat Decision settings file was not found at the configured local path." }
    $coreSettings = Get-Content -LiteralPath $coreSettingsPath -Raw | ConvertFrom-Json
    $coreDecision = $coreSettings.decision
    if ($coreDecision.enabled -ne $true -or [string]::IsNullOrWhiteSpace([string]$coreDecision.model_id)) { throw "Atomic Chat has no enabled Decision model configured." }
    $aliasPattern = '(?<!\S)-a\s+' + [regex]::Escape([string]$coreDecision.model_id) + '(?:\s|$)'
    $decisionProcess = Get-CimInstance Win32_Process -Filter "Name='llama-server.exe'" | Where-Object { $_.CommandLine -match $aliasPattern -and $_.CommandLine -match '--port\s+(\d+)' } | Select-Object -First 1
    if (-not $decisionProcess -or $decisionProcess.CommandLine -notmatch '--port\s+(\d+)') { throw "The configured Atomic Chat Decision model has no running llama-server process. Open Atomic Chat and start its Decision model/server, then rerun this launcher." }
    $decisionPort = [int]$Matches[1]
    $decisionListener = @(Get-NetTCPConnection -State Listen -LocalPort $decisionPort -ErrorAction SilentlyContinue)
    if (-not $decisionListener) { throw "Atomic Chat Decision model process exists but its configured dynamic port $decisionPort is not listening." }
    $decisionHealth = Invoke-RestMethod -Uri "http://127.0.0.1:$decisionPort/health" -TimeoutSec 5
    if ($decisionHealth.status -ne "ok") { throw "Atomic Chat Decision model health endpoint did not report ok at its active port." }
    return [pscustomobject]@{
      Ready = $true
      ChatBaseUrl = [string]$llm.atomicBaseUrl
      ChatModel = [string]$llm.atomicAgentModel
      DecisionBaseUrl = [string]$llm.atomicDecisionBaseUrl
      DecisionModel = [string]$llm.atomicDecisionModel
      DecisionStatus = [string]$catalog.roles.decision.status
      DecisionMessage = [string]$catalog.roles.decision.message
      DecisionRuntimeModelId = [string]$coreDecision.model_id
      DecisionRuntimePort = $decisionPort
    }
  } catch {
    throw "Could not verify Atomic Chat and Decision prerequisites through MMSS at $AppBaseUrl. Ensure the MMSS web app is running and Atomic Chat's local API and configured Decision model are available. Details: $($_.Exception.Message)"
  }
}

if (-not (Test-Path -LiteralPath $agentExe)) { throw "Atomic Agent executable not found at the expected per-user install path: $agentExe" }
$apiKey = Read-EnvValue $envFile "ATOMIC_AGENT_API_KEY"
if ([string]::IsNullOrWhiteSpace($apiKey)) { throw "ATOMIC_AGENT_API_KEY is missing in the local project .env.local. Set it there; this launcher never prints the value." }
$chatApiKey = Read-EnvValue $envFile "ATOMIC_CHAT_API_KEY"
if ([string]::IsNullOrWhiteSpace($chatApiKey)) { throw "ATOMIC_CHAT_API_KEY is missing in the local project .env.local. Atomic Agent's configured Atomic Chat provider cannot authenticate without it." }

$appBaseUrl = Read-EnvValue $envFile "MMSS_APP_BASE_URL"
if ([string]::IsNullOrWhiteSpace($appBaseUrl)) { $appBaseUrl = "http://127.0.0.1:3000" }
$appBaseUrl = $appBaseUrl.TrimEnd("/")
$decisionReadiness = Get-MmssDecisionReadiness $appBaseUrl
Write-Host "Atomic Chat LLM gateway verified: $($decisionReadiness.ChatBaseUrl) (model $($decisionReadiness.ChatModel))."
Write-Host "MMSS Decision configured: $($decisionReadiness.DecisionModel) at $($decisionReadiness.DecisionBaseUrl) (catalog status: $($decisionReadiness.DecisionStatus))."
Write-Host "Atomic Chat Decision model process: $($decisionReadiness.DecisionRuntimeModelId) on verified dynamic port $($decisionReadiness.DecisionRuntimePort)."
if ($decisionReadiness.DecisionStatus -eq "manual") {
  Write-Warning "Atomic Chat does not advertise the Decision output modality in its model catalog. This launcher verifies the configured local endpoint/model process, but an actual typed Decision request is required to verify inference. It checks the Decision model managed by Atomic Chat; it does not start or stop Atomic Chat."
}

$configuredBase = Read-EnvValue $envFile "ATOMIC_AGENT_BASE_URL"
if ([string]::IsNullOrWhiteSpace($configuredBase)) { $configuredBase = "http://127.0.0.1:8787" }
try { $baseUri = [Uri]$configuredBase } catch { throw "ATOMIC_AGENT_BASE_URL is not a valid URL." }
if ($baseUri.Scheme -ne "http" -or $baseUri.Host -notin @("127.0.0.1", "localhost", "[::1]") -or $baseUri.AbsolutePath -notin @("/", "") -or $baseUri.Query -or $baseUri.Fragment) {
  throw "Atomic Agent must use a loopback HTTP URL without a path, query, or fragment. Current configured endpoint is rejected."
}
$baseUrl = $baseUri.GetLeftPart([UriPartial]::Authority).TrimEnd("/")
$port = $baseUri.Port

$workspace = Join-Path $env:USERPROFILE ".atomic-agent\mmss-agent-workspace"
if (-not (Test-Path -LiteralPath $workspace)) { New-Item -ItemType Directory -Path $workspace -Force | Out-Null }
$occupied = @(Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue)
if ($occupied.Count -gt 0) {
  $existing = Test-AgentEndpoint $baseUrl $apiKey
  if ($existing.Healthy) {
    Write-Host "Atomic Agent is already healthy at $baseUrl (port $port)."
    Write-Host "HTTP checks: /health, /v1/models, /api/capabilities passed. No second process started."
    Write-Host "Models endpoint: $($existing.Models -join ', ')"
    exit 0
  }
  $owners = $occupied | ForEach-Object { "PID $($_.OwningProcess)" }
  throw "Port $port is occupied ($($owners -join ', ')), but the expected Atomic Agent API checks failed. Nothing was stopped. Check the process and API key before choosing another endpoint."
}

if (Test-Path -LiteralPath $configFile) {
  $agentConfig = Get-Content -LiteralPath $configFile -Raw | ConvertFrom-Json
  $remoteChannels = @("telegram", "discord") | Where-Object { $agentConfig.$_.enabled -eq $true }
  if ($remoteChannels.Count -gt 0) {
    $tuiProcesses = @(Get-CimInstance Win32_Process -Filter "Name='atomic-agent.exe'" | Where-Object { $_.CommandLine -notmatch "\bserve\b" })
    if ($tuiProcesses.Count -gt 0) {
      throw "Enabled remote channels ($($remoteChannels -join ', ')) may already belong to the open Atomic Agent TUI. Close the TUI or disable those channels before starting a second runtime."
    }
  }
}

$stdoutLog = Join-Path $stateRoot "mmss-serve.stdout.log"
$stderrLog = Join-Path $stateRoot "mmss-serve.stderr.log"
$argumentLine = 'serve --host 127.0.0.1 --port {0} --cwd "{1}" --no-parent-exit' -f $port, $workspace
$previousKey = [Environment]::GetEnvironmentVariable("ATOMIC_AGENT_API_KEY", "Process")
$previousChatKey = [Environment]::GetEnvironmentVariable("ATOMIC_CHAT_API_KEY", "Process")
try {
  [Environment]::SetEnvironmentVariable("ATOMIC_AGENT_API_KEY", $apiKey, "Process")
  [Environment]::SetEnvironmentVariable("ATOMIC_CHAT_API_KEY", $chatApiKey, "Process")
  $serverProcess = Start-Process -FilePath $agentExe -ArgumentList $argumentLine -WorkingDirectory $workspace -WindowStyle Hidden -PassThru -RedirectStandardOutput $stdoutLog -RedirectStandardError $stderrLog
} finally {
  [Environment]::SetEnvironmentVariable("ATOMIC_AGENT_API_KEY", $previousKey, "Process")
  [Environment]::SetEnvironmentVariable("ATOMIC_CHAT_API_KEY", $previousChatKey, "Process")
  $apiKey = $null
  $chatApiKey = $null
}

Write-Host "Starting Atomic Agent serve. PID: $($serverProcess.Id)"
Write-Host "Configured MMSS → Agent endpoint: $baseUrl"
$deadline = (Get-Date).AddSeconds(90)
$verified = $null
while ((Get-Date) -lt $deadline) {
  Start-Sleep -Seconds 2
  $serverProcess.Refresh()
  if ($serverProcess.HasExited) { break }
  $checkKey = Read-EnvValue $envFile "ATOMIC_AGENT_API_KEY"
  $verified = Test-AgentEndpoint $baseUrl $checkKey
  $checkKey = $null
  if ($verified.Healthy) { break }
}

if ($serverProcess.HasExited -or -not $verified -or -not $verified.Healthy) {
  Write-Host "Atomic Agent API did not pass all checks within 90 seconds."
  Write-Host "Process PID: $($serverProcess.Id); exited: $($serverProcess.HasExited)"
  Write-Host "Logs (local, may contain diagnostic context): $stdoutLog ; $stderrLog"
  exit 1
}

$reportedVersion = if ($verified.Health.version) { $verified.Health.version } else { "version not reported" }
if ($verified.Health.status -eq "degraded") {
  $configPath = Join-Path $env:USERPROFILE ".atomic-agent\config.json"
  $activeProvider = if (Test-Path -LiteralPath $configPath) { (Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json).llm.activeTextProvider } else { "unknown" }
  Write-Warning "Atomic Agent HTTP runtime is responding at $baseUrl (port $port), $reportedVersion. Its local-model probe is degraded; configured active text provider is '$activeProvider'. The monitor separates these states."
} else {
  Write-Host "Atomic Agent HTTP runtime is ready: $baseUrl (port $port), $reportedVersion."
}
Write-Host "Passed: GET /health, GET /v1/models, authenticated GET /api/capabilities."
Write-Host "Agent model API: $($verified.Models -join ', ')"
Write-Host "Logs: $stdoutLog ; $stderrLog"
