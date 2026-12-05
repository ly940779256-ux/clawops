# OpenClaw demo environment

The pack starts an isolated OpenClaw Gateway on `127.0.0.1:18790`. It never
uses the operator's default `~/.openclaw` state and does not install a Gateway
service.

Prerequisites: OpenClaw `2026.12.1` and Node.js >= 22.19.

## Real cloud mode

```powershell
npm run dev:cloud
.\tools\env\up.ps1 -Reset
```

The real cloud listens on `4100`. On first run the scripts create an isolated
workspace, install the local `clawops-agent` plugin and configure:

- `sidecarUrl = http://127.0.0.1:18791`
- `cloudUrl = http://127.0.0.1:4100`
- `sidecarEntry` = the absolute `apps/sidecar/src/index.ts` path in this repo
- `instanceId = demo-01`
- conversation access enabled for collector hooks

The plugin starts the sidecar in detached mode when `/health` is unavailable.
The child inherits the isolated `OPENCLAW_*` environment and writes
`~/.clawops/sidecar/spawn.log`. You can also start it manually with
`npm run dev:sidecar`.

The console is a separate process:

```powershell
npm run dev:console
```

Open `http://127.0.0.1:5173`, create an account, and use the **Onboard** page to
create an owned instance. The generated `tools/onboard/connect.ps1` command
targets the normal OpenClaw installation. For this isolated demo instance, pass
the instance identity to the environment script instead:

```powershell
.\tools\env\up.ps1 -Reset -InstanceId <id> -InstanceToken <token>
```

The cloud rejects unpaired instances; the environment only prints `Paired: yes`
when a token is present.

## Offline mock mode

Use the simulator instead of the real cloud:

```powershell
npm run dev:mock
.\tools\env\up.ps1 -CloudUrl http://127.0.0.1:4200
```

The mock server listens on `4200`. The same sidecar command channel, case
library and rule distillation are available offline. Scenarios 1–4 and the
default scenario 5 are simulated, not real OpenClaw faults. For real fault
drills use `tools/e2e` or scenario 5 with `-Local`.

## Reset

`-Reset` on PowerShell and `--reset` on Bash discard the isolated runtime and
rebuild it. On Windows the PowerShell script uses `rd /s /q` to remove deeply
nested plugin capture directories that `Remove-Item -Recurse` cannot delete.

Fault switches:

```powershell
.\tools\env\inject.ps1 1
.\tools\env\inject.ps1 2
.\tools\env\inject.ps1 3
.\tools\env\inject.ps1 4
.\tools\env\inject.ps1 5            # simulated gateway_down
.\tools\env\inject.ps1 5 -Local     # stop the real local Gateway
```

```bash
./tools/env/inject.sh 1
./tools/env/inject.sh 5 --local
```

Scenarios 1–4 and the default scenario 5 only drive the full simulator state
machine. Scenario 5 with `-Local` / `--local` stops the real local Gateway
without modifying its config, so the sidecar reports `gateway_down`. The local
mode is Windows/PowerShell only: it also restarts the sidecar outside the
Gateway Windows Job so the sidecar survives the stop. Restore the Gateway with
`openclaw gateway start` or by confirming the repair card. Real fault wiring for
the other scenarios is exercised by `tools/e2e/run.mjs`.
