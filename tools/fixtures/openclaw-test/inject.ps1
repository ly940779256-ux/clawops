[CmdletBinding()]
param(
  [Parameter(Mandatory = $true, Position = 0)]
  [ValidateSet("1", "2", "3", "4", "5")]
  [string]$Scenario,
  [string]$Service = "openclaw"
)

$ErrorActionPreference = "Stop"
$composeFile = Join-Path $PSScriptRoot "compose.yml"
$container = (& docker compose -f $composeFile ps -q $Service).Trim()
if (-not $container) {
  throw "Service '$Service' is not running. Start it with docker compose -f $composeFile up -d"
}

& docker exec -u node $container /opt/clawops/inject.sh $Scenario
if ($LASTEXITCODE -ne 0) {
  throw "Fault injection failed"
}

Write-Host "[clawops] Scenario $Scenario injected into $Service ($container)"
