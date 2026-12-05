[CmdletBinding()]
param(
  [Parameter(Mandatory = $true, Position = 0)]
  [ValidateSet("1", "2", "3", "4", "5")]
  [string]$Scenario,
  [string]$CloudUrl = "http://127.0.0.1:4200",
  [switch]$Local
)

$ErrorActionPreference = "Stop"
$names = @{
  "1" = "channel offline"
  "2" = "broken config"
  "3" = "skill failure loop"
  "4" = "stuck subagent"
  "5" = "whole instance down (gateway exited)"
}

function Get-OpenClawCommand {
  $command = Get-Command "openclaw.cmd" -ErrorAction SilentlyContinue
  if (-not $command) {
    $command = Get-Command "openclaw" -ErrorAction SilentlyContinue
  }
  if (-not $command) {
    throw "OpenClaw is not installed or not on PATH"
  }
  return $command.Source
}

function Read-OpenClawConfig {
  param([string]$ConfigPath)

  try {
    $text = [System.IO.File]::ReadAllText(
      $ConfigPath,
      [System.Text.Encoding]::UTF8
    )
    return $text | ConvertFrom-Json
  } catch {
    throw "Failed to parse the local OpenClaw config: $ConfigPath"
  }
}

function Get-GatewayPort {
  param([string]$ConfigPath)

  $port = 18789
  try {
    $config = Read-OpenClawConfig -ConfigPath $ConfigPath
    if ($config.gateway -and $config.gateway.port) {
      $port = [int]$config.gateway.port
    }
  } catch {
  }
  return $port
}

function Get-PluginConfig {
  param([string]$ConfigPath)

  $config = Read-OpenClawConfig -ConfigPath $ConfigPath
  $entry = $config.plugins.entries.'clawops-agent'
  if (-not $entry -or -not $entry.config) {
    throw "clawops-agent is not configured in $ConfigPath"
  }
  return $entry.config
}

function Get-PortProcessId {
  param([int]$Port)

  $connection = Get-NetTCPConnection -LocalPort $Port -State Listen `
    -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($connection) {
    return [int]$connection.OwningProcess
  }
  return $null
}

function Test-SidecarHealth {
  param([string]$SidecarUrl)

  try {
    $response = Invoke-WebRequest -UseBasicParsing `
      -Uri "$SidecarUrl/health" -TimeoutSec 2
    return ($response.StatusCode -ge 200 -and $response.StatusCode -lt 300)
  } catch {
    return $false
  }
}

function Stop-ProcessTree {
  param([int]$ProcessId)

  & taskkill /PID $ProcessId /T /F *> $null
}

function Start-DetachedSidecar {
  param(
    [string]$ConfigPath,
    $PluginConfig
  )

  $sidecarEntry = [string]$PluginConfig.sidecarEntry
  if (-not $sidecarEntry -or -not (Test-Path -LiteralPath $sidecarEntry)) {
    throw "Sidecar entry not found: $sidecarEntry"
  }
  if (-not $PluginConfig.instanceToken) {
    throw "The local instance has no instance token; pair it before injecting scenario 5"
  }

  $node = (Get-Command "node" -ErrorAction Stop).Source
  $logDir = Join-Path $HOME ".clawops\sidecar"
  New-Item -ItemType Directory -Force -Path $logDir | Out-Null
  $logPath = Join-Path $logDir "scenario5-sidecar.log"
  $errorLogPath = Join-Path $logDir "scenario5-sidecar.err.log"

  $environment = @{
    CLAWOPS_CLOUD_URL = [string]$PluginConfig.cloudUrl
    CLAWOPS_SIDECAR_URL = [string]$PluginConfig.sidecarUrl
    CLAWOPS_GATEWAY_URL = [string]$PluginConfig.gatewayUrl
    CLAWOPS_INSTANCE_ID = [string]$PluginConfig.instanceId
    CLAWOPS_INSTANCE_TOKEN = [string]$PluginConfig.instanceToken
    CLAWOPS_OPENCLAW_CONFIG = $ConfigPath
    OPENCLAW_CONFIG_PATH = $ConfigPath
  }
  $previous = @{}
  foreach ($name in $environment.Keys) {
    $previous[$name] = [Environment]::GetEnvironmentVariable($name, "Process")
    [Environment]::SetEnvironmentVariable($name, $environment[$name], "Process")
  }
  try {
    $process = Start-Process -FilePath $node `
      -ArgumentList @($sidecarEntry) `
      -WindowStyle Hidden -PassThru `
      -RedirectStandardOutput $logPath `
      -RedirectStandardError $errorLogPath
  } finally {
    foreach ($name in $previous.Keys) {
      [Environment]::SetEnvironmentVariable($name, $previous[$name], "Process")
    }
  }
  return @{ Process = $process; LogPath = $logPath; ErrorLogPath = $errorLogPath }
}

function Test-GatewayHealth {
  param([int]$Port)

  try {
    $response = Invoke-WebRequest -UseBasicParsing `
      -Uri "http://127.0.0.1:$Port/healthz" -TimeoutSec 2
    return ($response.StatusCode -ge 200 -and $response.StatusCode -lt 300)
  } catch {
    return $false
  }
}

function Stop-GatewayProcesses {
  param([int]$Port)

  $processes = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" `
    -ErrorAction SilentlyContinue | Where-Object {
      $_.CommandLine -and
      $_.CommandLine -match "openclaw" -and
      $_.CommandLine -match "gateway" -and
      ($_.CommandLine -match "--port\s+$Port(\s|$)" -or
        $_.CommandLine -match "task-supervisor")
    }
  foreach ($process in $processes) {
    Stop-ProcessTree -ProcessId $process.ProcessId
  }
}

function Invoke-LocalGatewayDown {
  $openclaw = Get-OpenClawCommand
  $configPath = Join-Path $HOME ".openclaw\openclaw.json"
  if (-not (Test-Path -LiteralPath $configPath)) {
    throw "Local OpenClaw config not found: $configPath"
  }

  $validation = & $openclaw config validate 2>&1 | Out-String
  if ($LASTEXITCODE -ne 0) {
    throw "Local OpenClaw config is invalid; scenario 5 needs a valid config.`n$validation"
  }

  $pluginConfig = Get-PluginConfig -ConfigPath $configPath
  $port = Get-GatewayPort -ConfigPath $configPath
  $sidecarUri = [Uri]([string]$pluginConfig.sidecarUrl)
  $sidecarPort = if ($sidecarUri.Port -gt 0) { $sidecarUri.Port } else { 18791 }
  $sidecarUrl = [string]$pluginConfig.sidecarUrl

  if (-not (Test-GatewayHealth -Port $port)) {
    throw "Gateway on port $port is not healthy; start it before injecting scenario 5"
  }

  if (Test-SidecarHealth -SidecarUrl $sidecarUrl) {
    $sidecarPid = Get-PortProcessId -Port $sidecarPort
    if ($sidecarPid) {
      Write-Host "[clawops] Moving the sidecar out of the Gateway job (pid $sidecarPid) ..."
      Stop-ProcessTree -ProcessId $sidecarPid
    }
    $deadline = (Get-Date).AddSeconds(15)
    while ((Get-Date) -lt $deadline -and (Test-SidecarHealth -SidecarUrl $sidecarUrl)) {
      Start-Sleep -Milliseconds 300
    }
  }

  Write-Host "[clawops] Starting a detached sidecar on port $sidecarPort ..."
  $sidecar = Start-DetachedSidecar -ConfigPath $configPath -PluginConfig $pluginConfig
  $deadline = (Get-Date).AddSeconds(20)
  while ((Get-Date) -lt $deadline -and -not (Test-SidecarHealth -SidecarUrl $sidecarUrl)) {
    if ($sidecar.Process.HasExited) {
      throw "Detached sidecar exited; see $($sidecar.ErrorLogPath)"
    }
    Start-Sleep -Milliseconds 500
  }
  if (-not (Test-SidecarHealth -SidecarUrl $sidecarUrl)) {
    throw "Detached sidecar did not become healthy; see $($sidecar.LogPath)"
  }

  Write-Host "[clawops] Stopping the local OpenClaw Gateway on port $port ..."
  $previousPreference = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  & $openclaw gateway stop --force 2>&1 | Out-Host
  $ErrorActionPreference = $previousPreference
  $deadline = (Get-Date).AddSeconds(15)
  while ((Get-Date) -lt $deadline -and (Test-GatewayHealth -Port $port)) {
    Start-Sleep -Milliseconds 500
  }

  if (Test-GatewayHealth -Port $port) {
    Write-Host "[clawops] Service stop did not take effect; stopping the Gateway process tree ..."
    Stop-GatewayProcesses -Port $port
    $deadline = (Get-Date).AddSeconds(10)
    while ((Get-Date) -lt $deadline -and (Test-GatewayHealth -Port $port)) {
      Start-Sleep -Milliseconds 500
    }
  }

  if (Test-GatewayHealth -Port $port) {
    throw "Gateway on port $port is still healthy; scenario 5 injection failed"
  }
  if (-not (Test-SidecarHealth -SidecarUrl $sidecarUrl)) {
    throw "The sidecar died with the Gateway; scenario 5 would not be observable"
  }

  Start-Sleep -Seconds 6
  Write-Host "[clawops] Injected scenario 5 ($($names["5"])) locally"
  Write-Host "  Config  : $configPath (unchanged)"
  Write-Host "  Gateway : port $port (no longer listening)"
  Write-Host "  Sidecar : $sidecarUrl (still running, pid $($sidecar.Process.Id))"
  Write-Host "  Expect  : sidecar reports gateway_down; dashboard shows '龙虾的后台进程失联了'"
  Write-Host "  Restore : openclaw gateway start"
}

if ($Local) {
  if ($Scenario -ne "5") {
    throw "-Local currently supports only scenario 5"
  }
  Invoke-LocalGatewayDown
  exit 0
}

$response = Invoke-RestMethod -Method Post `
  -Uri "$CloudUrl/demo/play?scenario=$Scenario" `
  -ContentType "application/json"

Write-Host "[clawops] Injected scenario $Scenario ($($names[$Scenario]))"
Write-Host "  Task: $($response.task_id)"
Write-Host "  Diagnosis appears in about 2 seconds; repair completes about 3 seconds after confirmation."
