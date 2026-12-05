# Connect an OpenClaw instance

The console creates an owned instance and displays a one-command installer. The
connector is downloaded directly from the ClawOps cloud after the instance token
is verified; users do not need to clone this repository.

## Prerequisites

- OpenClaw `2026.12.1` on `PATH`.
- Node.js `>= 22.19`.
- A running ClawOps cloud and console.
- Windows 10/11 (includes `tar.exe`) for the PowerShell installer.

## Flow

1. Open the console, create an account, and open **接入 / Onboard**.
2. Create an instance, or claim a legacy instance.
3. Copy the displayed PowerShell command and run it on the OpenClaw machine.
4. Enter the instance ID and one-time token when prompted.
5. Restart the Gateway:

```powershell
openclaw gateway restart
```

The installer:

- verifies the token through the connector download endpoint;
- downloads and extracts the version-matched connector from the cloud;
- installs or links `apps/agent-plugin` into the current OpenClaw environment;
- writes the cloud URL, Gateway URL, instance ID and instance token;
- relies on Node.js native TypeScript type stripping to start the sidecar;
- validates the resulting OpenClaw config.

The sidecar then authenticates every cloud request with the instance token and
should appear online within 15 seconds. It listens only on `127.0.0.1:18791`;
all cloud communication is outbound.

## Legacy instances

Instance rows created before accounts existed have no owner. The first registered
account acts as workspace owner and can claim them from the Onboard page.
Claiming preserves tasks, cases, events and audit history. The console then generates a new token and one-time
connector command; only the local credential needs to be refreshed.

## Development fallback

To build the connector bundle locally:

```powershell
npm run build:connector
```

The cloud lazily creates this archive during development if it is missing. The
production Docker image builds it at image-build time and serves it from:

```text
GET /api/agent/connector.tar.gz?instance_id=<id>
Authorization: Bearer <instance-token>
```

You can also run the source-tree connector directly:

```powershell
powershell -ExecutionPolicy Bypass -File .\tools\onboard\connect.ps1 `
  -CloudUrl "http://127.0.0.1:4100" `
  -InstanceId "claw-xxxxxxxxxx" `
  -InstanceToken "<one-time-token>"
```

## Security notes

- The token is shown once by the console and only its SHA-256 hash is stored in
  cloud SQLite.
- Resetting the token from the Onboard page immediately invalidates the old one.
- The bootstrap prompts for the token as a secure string instead of putting it in
  shell history.
- Do not commit a real instance token into the repository.
