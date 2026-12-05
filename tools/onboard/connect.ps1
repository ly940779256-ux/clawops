[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [string]$CloudUrl,
  [Parameter(Mandatory = $true)]
  [string]$InstanceId,
  [string]$InstanceToken,
  [int]$GatewayPort = 18789,
  [string]$SidecarUrl = "http://127.0.0.1:18791",
  [switch]$SkipValidation
)

$ErrorActionPreference = "Stop"
Write-Host "[clawops] onboarding installer 2026-12-05.4 (compiled plugin, copy install)"
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$sidecarEntry = Join-Path $repoRoot "apps\sidecar\standalone.mjs"
if (-not (Test-Path -LiteralPath $sidecarEntry)) {
  Write-Host "[clawops] Building the sidecar bundle ..."
  & node (Join-Path $repoRoot "tools\onboard\build-sidecar.mjs")
  if ($LASTEXITCODE -ne 0) { throw "Sidecar bundle build failed" }
}
$pluginDir = Join-Path $repoRoot "apps\agent-plugin"
$expectedVersion = "2026.12.1"

[Console]::OutputEncoding = [Text.Encoding]::UTF8
$OutputEncoding = [Text.UTF8Encoding]::new($false)
$env:Path = [Environment]::GetEnvironmentVariable("Path", "User") + ";" +
  [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + $env:Path

$openclaw = (Get-Command "openclaw.cmd" -ErrorAction SilentlyContinue).Source
if (-not $openclaw) {
  throw "OpenClaw is not installed. Install OpenClaw $expectedVersion, then retry."
}
$script:LastOpenClawExit = 0
function Invoke-OpenClaw {
  param([string[]]$Arguments)
  $previous = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    & $openclaw @Arguments
    $script:LastOpenClawExit = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $previous
  }
}
function Wait-GatewayStopped {
  param([int]$Port, [int]$TimeoutSec = 15)
  $deadline = (Get-Date).AddSeconds($TimeoutSec)
  while ((Get-Date) -lt $deadline) {
    $client = [System.Net.Sockets.TcpClient]::new()
    $open = $false
    try {
      $open = $client.ConnectAsync("127.0.0.1", $Port).Wait(300) -and $client.Connected
    } catch {
      $open = $false
    } finally {
      $client.Dispose()
    }
    if (-not $open) { return $true }
    Start-Sleep -Milliseconds 700
  }
  return $false
}
$version = (& $openclaw --version | Out-String)
if ($version -notmatch [Regex]::Escape($expectedVersion)) {
  throw "ClawOps requires OpenClaw $expectedVersion; found: $($version.Trim())"
}
if (-not (Test-Path -LiteralPath $sidecarEntry)) {
  throw "Sidecar bundle is missing."
}
if (-not (Test-Path -LiteralPath (Join-Path $repoRoot "node_modules\@earendil-works\pi-ai"))) {
  throw "Connector runtime dependencies are missing or incomplete."
}

if (-not $InstanceToken) {
  $InstanceToken = $env:CLAWOPS_INSTANCE_TOKEN
}
if (-not $InstanceToken) {
  $secure = Read-Host "Paste the one-time instance token" -AsSecureString
  $InstanceToken = [Net.NetworkCredential]::new("", $secure).Password
}
if (-not $InstanceToken) {
  throw "InstanceToken is required."
}

Invoke-OpenClaw @("plugins", "inspect", "clawops-agent", "--json") *> $null
if ($script:LastOpenClawExit -ne 0) {
  Write-Host "[clawops] Stopping the Gateway so the plugin installer gets offline state ownership ..."
  Invoke-OpenClaw @("gateway", "stop", "--force") *> $null
  if ($script:LastOpenClawExit -ne 0) {
    Write-Host "[clawops] Gateway was not running or could not be stopped; continuing."
  }
  if (-not (Wait-GatewayStopped -Port $GatewayPort)) {
    Write-Host "[clawops] Gateway port $GatewayPort is still open; continuing anyway."
  }

  $installed = $false
  for ($attempt = 1; $attempt -le 3 -and -not $installed; $attempt++) {
    Write-Host "[clawops] Installing the companion plugin (attempt $attempt) ..."
    Invoke-OpenClaw @("plugins", "install", "--force", "--accept-capabilities", "--acknowledge-install-policy-warning", $pluginDir)
    if ($script:LastOpenClawExit -eq 0) {
      $installed = $true
    } else {
      Write-Host "[clawops] Plugin install failed; waiting for the Gateway to release state ownership ..."
      Invoke-OpenClaw @("gateway", "stop", "--force") *> $null
      $null = Wait-GatewayStopped -Port $GatewayPort
    }
  }
  if (-not $installed) { throw "Companion plugin installation failed" }
}

$pluginPatch = @{
  plugins = @{
    entries = @{
      "clawops-agent" = @{
        enabled = $true
        config = @{
          sidecarUrl = $SidecarUrl
          sidecarEntry = $sidecarEntry
          cloudUrl = $CloudUrl.TrimEnd("/")
          gatewayUrl = "http://127.0.0.1:$GatewayPort"
          instanceId = $InstanceId
          instanceToken = $InstanceToken
          reportEnabled = $true
        }
        hooks = @{
          allowConversationAccess = $true
        }
      }
    }
  }
} | ConvertTo-Json -Depth 10 -Compress

Write-Host "[clawops] Stopping the Gateway before applying configuration ..."
Invoke-OpenClaw @("gateway", "stop", "--force") *> $null
$null = Wait-GatewayStopped -Port $GatewayPort

$previous = $ErrorActionPreference
$ErrorActionPreference = "Continue"
try {
  $pluginPatch | & $openclaw config patch --stdin
} finally {
  $ErrorActionPreference = $previous
}
if ($LASTEXITCODE -ne 0) {
  $verified = $false
  $previous = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    $readBack = & $openclaw config get plugins.entries.clawops-agent.config.instanceId 2>$null
    $verified = ($LASTEXITCODE -eq 0) -and (("$readBack").Trim() -match [Regex]::Escape($InstanceId))
  } finally {
    $ErrorActionPreference = $previous
  }
  if (-not $verified) { throw "ClawOps plugin configuration failed" }
  Write-Warning "Configuration was written but not applied live; the Gateway restart will load it."
}

if (-not $SkipValidation) {
  $previous = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    & $openclaw config validate
  } finally {
    $ErrorActionPreference = $previous
  }
  if ($LASTEXITCODE -ne 0) { throw "OpenClaw config validation failed" }
}

Write-Host ""
Write-Host "[clawops] Instance configured"
Write-Host "  Cloud   : $CloudUrl"
Write-Host "  Instance: $InstanceId"
Write-Host "  Gateway : http://127.0.0.1:$GatewayPort"
Write-Host "  Sidecar : $SidecarUrl"
Write-Host ""
Write-Host "Restart the OpenClaw Gateway so the plugin reloads:"
Write-Host "  openclaw gateway restart"
Write-Host ""
Write-Host "The instance should appear online in the ClawOps console within 15 seconds."
