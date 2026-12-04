# OpenClaw demo environment

This pack starts an isolated OpenClaw instance on `127.0.0.1:18790`. It never
uses the operator's default `~/.openclaw` state and does not install a Gateway
service.

Prerequisite: OpenClaw `2026.12.1`, Node.js 20 or newer, and the mock server
running on port 4200.

```powershell
npm run dev:mock
.\tools\env\up.ps1
```

```bash
npm run dev:mock
./tools/env/up.sh
```

On first run the scripts create an isolated workspace, install the local
`clawops-agent` plugin, and point it at the sidecar:

- `sidecarUrl = http://127.0.0.1:18791`
- `instanceId = demo-01`
- conversation access enabled for the collector work in T04

The plugin only forwards hooks to the sidecar. It has no cloud URL and no model
key.

Start the sidecar in a third terminal when you want the real guardian loop:

```powershell
$env:CLAWOPS_GATEWAY_URL = "http://127.0.0.1:18790"
$env:CLAWOPS_CLOUD_URL = "http://127.0.0.1:4200"
npm run dev:sidecar
```

Use `-Reset` on PowerShell or `--reset` on Bash to discard the isolated runtime
and rebuild it.

## Fault switches

The pre-event mock loop accepts four switches:

```powershell
.\tools\env\inject.ps1 1
.\tools\env\inject.ps1 2
.\tools\env\inject.ps1 3
.\tools\env\inject.ps1 4
```

```bash
./tools/env/inject.sh 1
```

These switches drive the full simulator state machine, including the sidecar
command channel, case library and rule distillation. They do not mutate the
real OpenClaw process yet; live fault wiring belongs to T13-T16 and T03-T07.
Scenario 2 is currently simulated in the same flow, not written into the
isolated config.
