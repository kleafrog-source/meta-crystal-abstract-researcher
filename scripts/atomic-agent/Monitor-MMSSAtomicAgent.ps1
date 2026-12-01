[CmdletBinding()]
param(
  [switch]$ShowLogTail,
  [ValidateRange(1, 100)][int]$Tail = 20
)

$ErrorActionPreference = "Stop"
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$envFile = Join-Path $projectRoot ".env.local"

function Read-EnvValue([string]$Path, [string]$Name) {
  if (-not (Test-Path -LiteralPath $Path)) { return $null }
  foreach ($line in Get-Content -LiteralPath $Path) {
    if ($line -match "^\s*(?:export\s+)?$([regex]::Escape($Name))\s*=\s*(.*?)\s*$") {
      $value = $Matches[1].Trim()
      if ($value.Length -ge 2 -and (($value.StartsWith('"') -and $value.EndsWith('"')) -or ($value.StartsWith("'") -and $value.EndsWith("'")))) { $value = $value.Substring(1, $value.Length - 2) }
      return $value
    }
  }
  return $null
}

function Get-HttpResult([string]$Url, [hashtable]$Headers = @{}, [int]$Timeout = 5) {
  try { return [pscustomobject]@{ Status = 200; Body = (Invoke-RestMethod -Uri $Url -Headers $Headers -TimeoutSec $Timeout); Error = $null } }
  catch {
    $status = $null
    if ($_.Exception.Response) { try { $status = [int]$_.Exception.Response.StatusCode } catch {} }
    if ($null -eq $status) { $status = "unreachable" }
    return [pscustomobject]@{ Status = $status; Body = $null; Error = $_.Exception.GetType().Name }
  }
}

$base = Read-EnvValue $envFile "ATOMIC_AGENT_BASE_URL"
if ([string]::IsNullOrWhiteSpace($base)) { $base = "http://127.0.0.1:8787" }
$base = $base.TrimEnd("/")
$uri = [Uri]$base
$agentConfigPath = Join-Path $env:USERPROFILE ".atomic-agent\config.json"
$activeProvider = "unknown"
if (Test-Path -LiteralPath $agentConfigPath) {
  $agentConfig = Get-Content -LiteralPath $agentConfigPath -Raw | ConvertFrom-Json
  if ($agentConfig.llm.activeTextProvider) { $activeProvider = $agentConfig.llm.activeTextProvider }
}
$agentKey = Read-EnvValue $envFile "ATOMIC_AGENT_API_KEY"
$chatKey = Read-EnvValue $envFile "ATOMIC_CHAT_API_KEY"

Write-Host "=== Atomic Agent / MMSS connection monitor ==="
Write-Host "MMSS configured Agent URL: $base"
Write-Host "Agent active text provider: $activeProvider"
$listener = @(Get-NetTCPConnection -State Listen -LocalPort $uri.Port -ErrorAction SilentlyContinue)
if ($listener.Count -eq 0) { Write-Host "Agent port $($uri.Port): no listener" }
else {
  foreach ($entry in $listener) {
    $owner = Get-CimInstance Win32_Process -Filter "ProcessId=$($entry.OwningProcess)" -ErrorAction SilentlyContinue
    Write-Host "Listener: $($entry.LocalAddress):$($entry.LocalPort), PID $($entry.OwningProcess), process $($owner.Name)"
  }
}

$health = Get-HttpResult "$base/health"
$models = Get-HttpResult "$base/v1/models"
$headers = @{}
if ($agentKey) { $headers.Authorization = "Bearer $agentKey" }
$caps = Get-HttpResult "$base/api/capabilities" $headers
Write-Host "Agent /health: HTTP $($health.Status)$(if ($health.Body.status) { " ($($health.Body.status))" })"
if ($health.Body.llama) { Write-Host "Agent local-model probe: reachable=$($health.Body.llama.reachable), URL=$($health.Body.llama.url)$(if ($health.Body.llama.error) { ", reason=$($health.Body.llama.error)" })" }
Write-Host "Agent /v1/models: HTTP $($models.Status)$(if ($models.Body.data) { " ($(@($models.Body.data).Count) model entry/entries)" })"
Write-Host "Agent /api/capabilities: HTTP $($caps.Status)$(if (-not $agentKey) { ' (MMSS API key missing from .env.local)' })"
if ($caps.Status -eq 404) { Write-Host "Endpoint mismatch: this listener does not expose Atomic Agent capabilities API." }

$mmss = Get-HttpResult "http://127.0.0.1:3000/api/atomic-agent/status"
if ($mmss.Status -eq 200) {
  Write-Host "MMSS bridge status: connected=$($mmss.Body.connected)$(if ($mmss.Body.version) { ", version=$($mmss.Body.version)" })$(if ($mmss.Body.error) { ", error=$($mmss.Body.error)" })"
} else { Write-Host "MMSS bridge API on port 3000: HTTP $($mmss.Status) ($($mmss.Error)); app may be stopped or on another port." }

$chatHeaders = @{}
if ($chatKey) { $chatHeaders.Authorization = "Bearer $chatKey" }
$chat = Get-HttpResult "http://127.0.0.1:1337/v1/models" $chatHeaders
Write-Host "Atomic Chat gateway :1337/v1/models: HTTP $($chat.Status)$(if ($chat.Body.data) { " ($(@($chat.Body.data).Count) model IDs)" })"
if (-not $chatKey) { Write-Host "Atomic Chat key not found in project .env.local; probe may be unauthorized." }

$appBase = Read-EnvValue $envFile "MMSS_APP_BASE_URL"
if ([string]::IsNullOrWhiteSpace($appBase)) { $appBase = "http://127.0.0.1:3000" }
$appBase = $appBase.TrimEnd("/")
$settingsResult = Get-HttpResult "$appBase/api/settings"
if ($settingsResult.Status -eq 200 -and $settingsResult.Body.llm) {
  $llmSettings = $settingsResult.Body.llm
  Write-Host "MMSS Decision config: model='$($llmSettings.atomicDecisionModel)' endpoint=$($llmSettings.atomicDecisionBaseUrl)"
  $modelCatalogUrl = "$appBase/api/atomic-chat/models?atomicBaseUrl=$([Uri]::EscapeDataString([string]$llmSettings.atomicBaseUrl))&decisionBaseUrl=$([Uri]::EscapeDataString([string]$llmSettings.atomicDecisionBaseUrl))"
  $decisionCatalog = Get-HttpResult $modelCatalogUrl @{} 20
  if ($decisionCatalog.Status -eq 200) { Write-Host "Decision catalog: $($decisionCatalog.Body.roles.decision.status) — $($decisionCatalog.Body.roles.decision.message)" }
  else { Write-Host "Decision catalog check: HTTP $($decisionCatalog.Status) ($($decisionCatalog.Error))" }

  $coreSettingsPath = Read-EnvValue $envFile "ATOMIC_CORE_SETTINGS_PATH"
  if ([string]::IsNullOrWhiteSpace($coreSettingsPath)) { $coreSettingsPath = "D:\tools\atomicdata\atomic-core\settings.json" }
  if (Test-Path -LiteralPath $coreSettingsPath) {
    $coreDecision = (Get-Content -LiteralPath $coreSettingsPath -Raw | ConvertFrom-Json).decision
    $aliasPattern = '(?<!\S)-a\s+' + [regex]::Escape([string]$coreDecision.model_id) + '(?:\s|$)'
    $decisionProcess = Get-CimInstance Win32_Process -Filter "Name='llama-server.exe'" | Where-Object { $_.CommandLine -match $aliasPattern -and $_.CommandLine -match '--port\s+(\d+)' } | Select-Object -First 1
    if ($decisionProcess -and $decisionProcess.CommandLine -match '--port\s+(\d+)') {
      $decisionPort = [int]$Matches[1]
      $decisionHealth = Get-HttpResult "http://127.0.0.1:$decisionPort/health"
      Write-Host "Atomic Chat Decision process: enabled=$($coreDecision.enabled), modelId=$($coreDecision.model_id), dynamic port=$decisionPort, health HTTP $($decisionHealth.Status)$(if ($decisionHealth.Body.status) { " ($($decisionHealth.Body.status))" })"
    } else { Write-Host "Atomic Chat Decision process: configured model '$($coreDecision.model_id)' has no matching llama-server listener." }
  } else { Write-Host "Atomic Chat Decision settings: not found at $coreSettingsPath; set ATOMIC_CORE_SETTINGS_PATH if installed elsewhere." }
} else { Write-Host "MMSS settings API: HTTP $($settingsResult.Status) ($($settingsResult.Error)); cannot inspect Decision config." }

$procRows = @(Get-CimInstance Win32_Process | Where-Object { $_.Name -eq "atomic-agent.exe" } | ForEach-Object { [pscustomobject]@{ PID = $_.ProcessId; IsServe = $_.CommandLine -match '\bserve\b'; CommandLineLength = ($_.CommandLine).Length } })
if ($procRows.Count -eq 0) { Write-Host "atomic-agent.exe process: not found" }
else { foreach ($p in $procRows) { Write-Host "atomic-agent.exe PID $($p.PID): serve-command=$($p.IsServe) (command length $($p.CommandLineLength))" } }

if ($ShowLogTail) {
  foreach ($path in @((Join-Path $env:LOCALAPPDATA "atomic-agent\mmss-serve.stdout.log"),(Join-Path $env:LOCALAPPDATA "atomic-agent\mmss-serve.stderr.log"))) {
    Write-Host "--- $path ---"
    if (Test-Path -LiteralPath $path) {
      Get-Content -LiteralPath $path -Tail $Tail | ForEach-Object {
        $safe = $_ -replace '(?i)(Bearer\s+)[A-Za-z0-9._~+/-]+=*', '$1<redacted>' -replace '(?i)((?:api[_-]?key|token|secret|password)\s*[:=]\s*)[^\s,;]+', '$1<redacted>'
        Write-Host $safe
      }
    } else { Write-Host "No log file." }
  }
}
