# OpenClaw fault test image

Test-only fixture. It does not modify the production ClawOps plugin, cloud
server, or mock server.

The flow is:

```text
start a normal OpenClaw container
  → run an injection script against the live container
  → inspect the resulting fault
  → the test driver plays the sidecar role: fault → diagnose command → ack
    → diag_result → repair command → ack → repair_result
  → mock cloud creates the task, stores the case and updates its case library
```

> **Contract v2:** this directory now targets contract v2 (`fault` events with
> signatures, `diagnose | repair` commands with ack). The published
> `2026.12.1` image still carries the v1 driver and cannot drive a v2 cloud.
> Rebuild it with the command at the end of this README before using it.

The image is always normal at boot. It is not pre-broken and does not inject a
fault in its entrypoint.

## Image

```text
ghcr.io/ly940779256-ux/clawops/openclaw-test:2026.12.1
```

Contents:

- Official OpenClaw `2026.12.1`
- DeepSeek provider configured with the private test key
- Feishu plugin installed, but no live Feishu account configured
- A clean Linux state seed, without Windows sessions, logs, or plugin binaries
- A test-only driver used after fault injection

Image size is about 2.99 GB because the upstream OpenClaw runtime itself is
2.81 GB.

## Security warning

The test image contains a model API key in private image layers. Anyone allowed
to pull the image can extract it. Rotate the key after the hackathon and never
publish this image publicly.

## Run the normal instance

Authenticate to GHCR first:

```powershell
gh auth token | docker login ghcr.io -u <github-user> --password-stdin
```

Start the mock cloud and normal OpenClaw instance:

```powershell
docker compose up -d mock-server
docker compose -f .\tools\fixtures\openclaw-test\compose.yml pull
docker compose -f .\tools\fixtures\openclaw-test\compose.yml up -d
```

The normal Gateway is exposed at `http://127.0.0.1:18800/healthz`.

## Inject a fault after startup

```powershell
.\tools\fixtures\openclaw-test\inject.ps1 1
```

```bash
./tools/fixtures/openclaw-test/inject-host.sh 1
```

| Scenario | Injection behavior | Result |
|---|---|---|
| `1` | Replace Feishu channel config with invalid credentials | Channel is broken; Gateway remains running |
| `2` | Back up config, write invalid JSON, stop Gateway | Gateway exits with a real config error |
| `3` | Create a test marker and submit a deterministic tool-loop event | Gateway remains normal; UI fixture receives tool-loop |
| `4` | Create a test marker and submit a deterministic stuck-subagent event | Gateway remains normal; UI fixture receives subagent warning |

For all scenarios the test-only driver sends the `fault` event with its
signature, acknowledges the `diagnose` command, publishes a template card, then
waits for the user's confirmation, acknowledges the `repair` command and
reports the result with a verification block.

Scenarios 3 and 4 are deterministic UI fixtures, not evidence that a real model
produced those failures. Scenarios 1 and 2 produce real OpenClaw configuration
faults. True automatic cloud detection requires the production plugin hooks
(T04), sidecar fault detection (T05) and cloud state machine (T09), which are
intentionally not part of this fixture.

View injected activity:

```powershell
docker logs clawops-openclaw-test-openclaw-1 --tail 80
docker exec -u node clawops-openclaw-test-openclaw-1 cat /tmp/clawops-scenario-driver.log
```

## Reset

Restarting the container restores the clean seed:

```powershell
docker compose -f .\tools\fixtures\openclaw-test\compose.yml restart
```

Stop everything:

```powershell
docker compose -f .\tools\fixtures\openclaw-test\compose.yml down -v
docker compose down
```

## Build and publish

The key is supplied only as a BuildKit secret and is never stored in the Git
repository.

```powershell
$keyFile = "$env:TEMP\deepseek-key.txt"
$key = Read-Host "DeepSeek API Key"
Set-Content -LiteralPath $keyFile -Value $key -NoNewline
$image = "ghcr.io/ly940779256-ux/clawops/openclaw-test"
docker build --secret "id=deepseek_key,src=$keyFile" `
  -f .\tools\fixtures\openclaw-test\Dockerfile `
  -t "${image}:2026.12.1" .
docker push "${image}:2026.12.1"
Remove-Item $keyFile
Remove-Variable key
```
