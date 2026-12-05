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

& $openclaw plugins inspect clawops-agent --json *> $null
if ($LASTEXITCODE -ne 0) {
  Write-Host "[clawops] Stopping the Gateway so the plugin installer gets offline state ownership ..."
  & $openclaw gateway stop *> $null
  if ($LASTEXITCODE -ne 0) {
    Write-Host "[clawops] Gateway was not running or could not be stopped; continuing."
  }
  Start-Sleep -Seconds 3

  $installed = $false
  for ($attempt = 1; $attempt -le 3 -and -not $installed; $attempt++) {
    Write-Host "[clawops] Installing the companion plugin (attempt $attempt) ..."
    & $openclaw plugins install --link $pluginDir --force --accept-capabilities
    if ($LASTEXITCODE -eq 0) {
      $installed = $true
    } else {
      Write-Host "[clawops] Plugin install failed; waiting for the Gateway to release state ownership ..."
      & $openclaw gateway stop *> $null
      Start-Sleep -Seconds 3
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

$pluginPatch | & $openclaw config patch --stdin
if ($LASTEXITCODE -ne 0) { throw "ClawOps plugin configuration failed" }

if (-not $SkipValidation) {
  & $openclaw config validate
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
