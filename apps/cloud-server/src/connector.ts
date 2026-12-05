import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const defaultArchive = resolve(repoRoot, "clawops-connector.tar.gz");
const buildScript = resolve(repoRoot, "tools", "onboard", "build-bundle.mjs");

export function connectorArchivePath(): string {
  return resolve(process.env.CLAWOPS_CONNECTOR_ARCHIVE ?? defaultArchive);
}

export function ensureConnectorArchive(): {
  ok: boolean;
  path: string;
  error?: string;
} {
  const path = connectorArchivePath();
  if (existsSync(path) && statSync(path).size > 0) return { ok: true, path };
  if (!existsSync(buildScript)) {
    return { ok: false, path, error: "connector bundle builder is unavailable" };
  }
  const result = spawnSync(process.execPath, [buildScript, path], {
    cwd: repoRoot,
    encoding: "utf8",
    timeout: 180_000,
  });
  if (result.error || result.status !== 0) {
    return {
      ok: false,
      path,
      error:
        result.error?.message ??
        result.stderr?.trim() ??
        `bundle builder exited ${result.status}`,
    };
  }
  return existsSync(path) && statSync(path).size > 0
    ? { ok: true, path }
    : { ok: false, path, error: "connector bundle was not created" };
}

export function installerScript(cloudUrl: string): string {
  const safeUrl = cloudUrl.replaceAll("'", "''");
  return `$ErrorActionPreference = "Stop"
Write-Host "[clawops] cloud installer 2026-12-05.4"
$cloud = '${safeUrl}'

$instanceId = if ($env:CLAWOPS_INSTANCE_ID) {
  $env:CLAWOPS_INSTANCE_ID.Trim()
} else {
  (Read-Host "Instance ID").Trim()
}
if (-not $instanceId) { throw "Instance ID is required." }

if ($env:CLAWOPS_INSTANCE_TOKEN) {
  $instanceToken = $env:CLAWOPS_INSTANCE_TOKEN
} else {
  $secure = Read-Host "Instance token" -AsSecureString
  $instanceToken = [Net.NetworkCredential]::new("", $secure).Password
}
if (-not $instanceToken) { throw "Instance token is required." }

$root = Join-Path $env:LOCALAPPDATA "ClawOps\\connector"
$archive = Join-Path $env:TEMP ("clawops-connector-{0}.tar.gz" -f [guid]::NewGuid().ToString("N"))

Write-Host "[clawops] Downloading the connector ..."
$uri = "$cloud/api/agent/connector.tar.gz?instance_id=" + [Uri]::EscapeDataString($instanceId)
Invoke-WebRequest -UseBasicParsing -Uri $uri -Headers @{ Authorization = "Bearer $instanceToken" } -OutFile $archive

if (-not (Get-Command tar -ErrorAction SilentlyContinue)) {
  throw "tar is required. Windows 10/11 includes tar.exe."
}
if (Test-Path -LiteralPath $root) {
  & cmd.exe /c "rd /s /q \`"$root\`""
  if ($LASTEXITCODE -ne 0) { throw "Could not remove the previous connector." }
}
New-Item -ItemType Directory -Force -Path $root | Out-Null
& tar -xzf $archive -C $root
if ($LASTEXITCODE -ne 0) { throw "Connector extraction failed." }

$env:CLAWOPS_INSTANCE_TOKEN = $instanceToken
try {
  & (Join-Path $root "tools\\onboard\\connect.ps1") -CloudUrl $cloud -InstanceId $instanceId
} finally {
  if ($env:CLAWOPS_NO_RESTART -ne "1") {
    $openclaw = (Get-Command "openclaw.cmd" -ErrorAction SilentlyContinue).Source
    if ($openclaw) {
      Write-Host "[clawops] Restarting the OpenClaw Gateway ..."
      $restartPrevious = $ErrorActionPreference
      $ErrorActionPreference = "Continue"
      try {
        & $openclaw gateway restart
        if ($LASTEXITCODE -ne 0) {
          Write-Warning "Automatic restart failed. Run: openclaw gateway restart"
        }
      } catch {
        Write-Warning "Automatic restart failed: $($_.Exception.Message)"
      } finally {
        $ErrorActionPreference = $restartPrevious
      }
    } else {
      Write-Warning "openclaw.cmd was not found on PATH. Run: openclaw gateway restart"
    }
  }
  Remove-Item Env:\\CLAWOPS_INSTANCE_TOKEN -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $archive -Force -ErrorAction SilentlyContinue
}
`;
}
