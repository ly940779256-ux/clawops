[CmdletBinding()]
param(
  [Parameter(Mandatory = $true, Position = 0)]
  [ValidateSet("1", "2", "3", "4")]
  [string]$Scenario,
  [string]$CloudUrl = "http://127.0.0.1:4200"
)

$ErrorActionPreference = "Stop"
$names = @{
  "1" = "channel offline"
  "2" = "broken config"
  "3" = "skill failure loop"
  "4" = "stuck subagent"
}

$response = Invoke-RestMethod -Method Post `
  -Uri "$CloudUrl/demo/play?scenario=$Scenario" `
  -ContentType "application/json"

Write-Host "[clawops] Injected scenario $Scenario ($($names[$Scenario]))"
Write-Host "  Task: $($response.task_id)"
Write-Host "  Diagnosis appears in about 2 seconds; repair completes about 3 seconds after confirmation."
