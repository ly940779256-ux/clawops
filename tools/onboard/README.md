# Connect an OpenClaw instance

`connect.ps1` is the machine-side half of ClawOps onboarding. The console creates
an owned instance and displays this connector command once; the command writes
the plugin configuration and binds the local Gateway to that cloud instance.

## Prerequisites

- OpenClaw `2026.12.1` on `PATH`.
- Node.js `>= 22.19`.
- A ClawOps source checkout with dependencies installed (`npm install`).
- A running ClawOps cloud and console.

```powershell
npm run dev:cloud
npm run dev:console
```

## Flow

1. Open <http://127.0.0.1:5173>, create an account, and open **接入 / Onboard**.
2. Create an instance. The console returns a one-time token and a command.
3. Run that command from the repository root on the OpenClaw machine:

```powershell
powershell -ExecutionPolicy Bypass -File .\tools\onboard\connect.ps1 `
  -CloudUrl "http://127.0.0.1:4100" `
  -InstanceId "claw-xxxxxxxxxx" `
  -InstanceToken "<one-time-token>"
```

4. Restart the Gateway:

```powershell
openclaw gateway restart
```

The plugin starts the sidecar. The sidecar authenticates every cloud request with
the instance token and should appear online within 15 seconds.

## What it changes

- Installs or links `apps/agent-plugin` into the current OpenClaw environment.
- Writes `clawops-agent` plugin config: cloud URL, Gateway URL, instance ID,
  instance token and sidecar entry.
- Enables conversation access for typed hooks.
- Validates the resulting OpenClaw config.
- Does not start a Windows service, register a login item, or expose any inbound
  port.

The sidecar still listens only on `127.0.0.1:18791`. All cloud communication is
outbound HTTPS/HTTP from the user's machine.

The default `-GatewayPort` is `18789`. Override it when the local Gateway uses a
different port.

## Security notes

- The token is displayed once by the console and only its SHA-256 hash is stored
  in cloud SQLite.
- Resetting the token from the Onboard page immediately invalidates the old one.
- Passing `-InstanceToken` puts the secret in shell history. Use an interactive
  prompt by omitting the argument, or clear the history entry afterward.
- Do not commit a real instance token into the repository.

Standalone packaging of the plugin and sidecar is still on the product roadmap;
the current connector assumes a source checkout.
