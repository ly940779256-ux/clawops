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
`clawops-agent` plugin, and enable it with:

- `cloudUrl = http://127.0.0.1:4200`
- `instanceId = demo-01`
- conversation access enabled for the collector work in T03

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

These switches drive the full simulator state machine. They do not mutate the
real OpenClaw process yet; live fault wiring belongs to T10-T13 and T03-T05.
Scenario 2 is currently simulated in the same flow, not written into the
isolated config.
