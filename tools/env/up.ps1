[CmdletBinding()]
param(
  [int]$Port = 18790,
  [string]$SidecarUrl = "http://127.0.0.1:18791",
  [string]$CloudUrl = "http://127.0.0.1:4100",
  [string]$InstanceId = "demo-01",
  [string]$InstanceToken = $env:CLAWOPS_INSTANCE_TOKEN,
  [switch]$Reset
)

$ErrorActionPreference = "Stop"
$envDir = $PSScriptRoot
$repoRoot = (Resolve-Path (Join-Path $envDir "..\..")).Path
$runtimeDir = Join-Path $envDir "runtime"
$stateDir = Join-Path $runtimeDir "state"
$configPath = Join-Path $stateDir "openclaw.json"
$workspaceDir = Join-Path $runtimeDir "workspace"
$pluginDir = Join-Path $repoRoot "apps\agent-plugin"
$pluginEntry = Join-Path $pluginDir "dist\index.js"
if (-not (Test-Path -LiteralPath $pluginEntry)) {
  Write-Host "[clawops] Building the plugin bundle ..."
  & node (Join-Path $repoRoot "tools\onboard\build-plugin.mjs")
  if ($LASTEXITCODE -ne 0) { throw "Plugin bundle build failed" }
}
$expectedVersion = "2026.12.1"

$env:OPENCLAW_HOME = Join-Path $runtimeDir "home"
$env:OPENCLAW_STATE_DIR = $stateDir
$env:OPENCLAW_CONFIG_PATH = $configPath
$env:Path = [Environment]::GetEnvironmentVariable("Path", "User") + ";" +
  [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + $env:Path
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$OutputEncoding = [Text.UTF8Encoding]::new($false)

$openclaw = (Get-Command "openclaw.cmd" -ErrorAction SilentlyContinue).Source
if (-not $openclaw) {
  throw "OpenClaw is not installed. Run: npm install -g openclaw@$expectedVersion --allow-scripts=openclaw"
}

$version = (& $openclaw --version | Out-String)
if ($version -notmatch [Regex]::Escape($expectedVersion)) {
  throw "This environment requires OpenClaw $expectedVersion; found: $($version.Trim())"
}

if ($Reset -and (Test-Path $runtimeDir)) {
  if ($env:OS -eq "Windows_NT") {
    & cmd.exe /c "rd /s /q `"$runtimeDir`""
    if ($LASTEXITCODE -ne 0) {
      throw "Failed to remove $runtimeDir (exit $LASTEXITCODE)"
    }
  } else {
    Remove-Item -LiteralPath $runtimeDir -Recurse -Force
  }
}
New-Item -ItemType Directory -Force -Path $stateDir, $workspaceDir | Out-Null

if (-not (Test-Path $configPath)) {
  Write-Host "[clawops] Initializing isolated instance $InstanceId ..."
  & $openclaw onboard --non-interactive --accept-risk --auth-choice skip `
    --mode local --gateway-port $Port --gateway-bind loopback `
    --skip-health --skip-channels --skip-skills --skip-ui --no-install-daemon `
    --workspace $workspaceDir
  if ($LASTEXITCODE -ne 0) { throw "OpenClaw initialization failed" }
}

& $openclaw plugins inspect clawops-agent --json *> $null
if ($LASTEXITCODE -ne 0) {
  Write-Host "[clawops] Linking the companion plugin ..."
  & $openclaw plugins install --link $pluginDir --force --accept-capabilities
  if ($LASTEXITCODE -ne 0) { throw "Companion plugin installation failed" }
}

$sidecarEntry = Join-Path $repoRoot "apps\sidecar\standalone.mjs"
if (-not (Test-Path -LiteralPath $sidecarEntry)) {
  & node (Join-Path $repoRoot "tools\onboard\build-sidecar.mjs")
  if ($LASTEXITCODE -ne 0) { throw "Sidecar bundle build failed" }
}
$pluginConfig = @{
  sidecarUrl = $SidecarUrl
  sidecarEntry = $sidecarEntry
  cloudUrl = $CloudUrl
  gatewayUrl = "http://127.0.0.1:$Port"
  instanceId = $InstanceId
  reportEnabled = $true
}
if ($InstanceToken) {
  $pluginConfig.instanceToken = $InstanceToken
}

$pluginPatch = @{
  plugins = @{
    entries = @{
      "clawops-agent" = @{
        enabled = $true
        config = $pluginConfig
        hooks = @{
          allowConversationAccess = $true
        }
      }
    }
  }
} | ConvertTo-Json -Depth 10 -Compress

$pluginPatch | & $openclaw config patch --stdin
if ($LASTEXITCODE -ne 0) { throw "Plugin configuration failed" }

& $openclaw plugins inspect clawops-agent --runtime --json *> $null
if ($LASTEXITCODE -ne 0) { throw "Plugin runtime inspection failed" }

Write-Host ""
Write-Host "[clawops] Environment ready"
Write-Host "  Gateway : http://127.0.0.1:$Port/"
Write-Host "  Instance: $InstanceId"
Write-Host "  Sidecar : $SidecarUrl"
Write-Host "  Cloud   : $CloudUrl"
Write-Host "  Paired  : $(if ($InstanceToken) { 'yes' } else { 'no (run the onboarding command first)' })"
Write-Host "  Config  : $configPath"
Write-Host "  Stop    : Ctrl+C"
Write-Host ""

& $openclaw gateway run --port $Port
exit $LASTEXITCODE
