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

> **Contract v2:** the image and driver both target contract v2 (`fault` events
> with signatures, `diagnose | repair` commands with ack). The chunked upload is
> published as digest
> `sha256:8175c0982131dd255eb83098c064f91fda6d55535db753d5164e8dde9910ad2c`.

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
| `5` | Stop the Gateway process, leaving its config untouched | Gateway is down; the driver reports `gateway_down` |

For all scenarios the test-only driver sends the `fault` event with its
signature, acknowledges the `diagnose` command, publishes a template card, then
waits for the user's confirmation, acknowledges the `repair` command and
reports the result with a verification block.

Scenarios 3 and 4 are deterministic UI fixtures, not evidence that a real model
produced those failures. Scenarios 1 and 2 produce real OpenClaw configuration
faults, and scenario 5 really stops the Gateway with a valid config. The fixture
driver still reports its own predetermined result; it is not evidence that the
production plugin, sidecar runbooks, or cloud detection completed a real repair.

View injected activity:

```powershell
docker logs clawops-openclaw-test-openclaw-1 --tail 80
docker exec -u node clawops-openclaw-test-openclaw-1 cat /tmp/clawops-scenario-driver.log
```

## Extended detector integration

With a real OpenClaw container, the production sidecar, and the real cloud API running,
`extended-e2e.mjs` verifies message, Cron, Provider, and memory notification/recovery
flows through actual sidecar and cloud HTTP endpoints:

```bash
CLAWOPS_CLOUD_URL=http://127.0.0.1:45100 \
CLAWOPS_SIDECAR_URL=http://127.0.0.1:45191 \
CLAWOPS_INSTANCE_ID=docker-extended \
CLAWOPS_MONITOR_MS=500 \
node tools/fixtures/openclaw-test/extended-e2e.mjs
```

The script uses deterministic hook inputs for failure boundaries. It does not perform
a real upgrade or send messages to real contacts. Upgrade failure rules are covered by
non-destructive snapshot tests; the Docker Gateway is used for real plugin, health,
update-status, and inspection integration.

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

### Resumable upload when the registry times out

`docker push` uses one large request per layer and can time out behind a proxy.
The repository also provides `tools/oci-chunked-push.mjs`, which exports an OCI
layout, uploads blobs in 4 MiB chunks, retries only the failed chunk, resumes
from `upload-state.json`, and skips blobs that already exist remotely.

```powershell
$layout = "$env:TEMP\clawops-oci"
New-Item -ItemType Directory -Force $layout | Out-Null
docker buildx build --provenance=false `
  --secret "id=deepseek_key,src=$keyFile" `
  -f .\tools\fixtures\openclaw-test\Dockerfile `
  --output "type=oci,dest=$env:TEMP\clawops-openclaw-test.tar" `
  -t "${image}:2026.12.1" .
tar -xf "$env:TEMP\clawops-openclaw-test.tar" -C $layout
$env:GHCR_TOKEN = gh auth token
$env:GHCR_USER = "ly940779256-ux"
node tools/oci-chunked-push.mjs `
  --layout $layout `
  --image "${image}:2026.12.1" `
  --state "$env:TEMP\clawops-upload-state.json"
```

If the process stops, rerun the same command with the same layout and state
file. The token is read from the environment and is not written into the OCI
layout or checkpoint file.
