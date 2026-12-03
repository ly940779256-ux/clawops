# OpenClaw fault test images

Test-only fixtures. They do not modify the production ClawOps plugin, cloud
server, or mock server.

One pinned OpenClaw image is prepared with a clean personal configuration seed:

- OpenClaw `2026.12.1`
- DeepSeek provider and the personal DeepSeek key
- Feishu plugin installed, but no live Feishu account connected
- A synthetic test driver that sends contract events and diagnosis cards
- No copied sessions, logs, Windows plugins, or Windows paths
- Fresh state copied from the seed on every new container

The same image is published under four scenario tags:

```text
ghcr.io/ly940779256-ux/clawops-openclaw-test:2026.12.1
ghcr.io/ly940779256-ux/clawops-openclaw-test:scenario-1-channel
ghcr.io/ly940779256-ux/clawops-openclaw-test:scenario-2-config
ghcr.io/ly940779256-ux/clawops-openclaw-test:scenario-3-tool-loop
ghcr.io/ly940779256-ux/clawops-openclaw-test:scenario-4-subagent
```

## Important security boundary

This test image contains a model API key in its private image layers. Anyone
allowed to pull the image can extract that key. Rotate the key after the
hackathon and never publish this test image publicly.

## Build and publish

The key is supplied only as a BuildKit secret and is not read from repository
files.

```powershell
$keyFile = "$env:TEMP\deepseek-key.txt"
$key = Read-Host "DeepSeek API Key"
Set-Content -LiteralPath $keyFile -Value $key -NoNewline
$image = "ghcr.io/ly940779256-ux/clawops-openclaw-test"
docker build --secret "id=deepseek_key,src=$keyFile" `
  -f .\tools\fixtures\openclaw-test\Dockerfile `
  -t "${image}:2026.12.1" .
foreach ($tag in "scenario-1-channel", "scenario-2-config", "scenario-3-tool-loop", "scenario-4-subagent") {
  docker tag "${image}:2026.12.1" "${image}:$tag"
  docker push "${image}:$tag"
}
docker push "${image}:2026.12.1"
Remove-Item $keyFile
Remove-Variable key
```

## Run one scenario

The packages are private. Authenticate to GHCR with a GitHub account that has
package read access:

```powershell
gh auth token | docker login ghcr.io -u <github-user> --password-stdin
```

Start the implementation-free mock cloud first:

```powershell
docker compose up -d mock-server
```

Then choose one profile:

```powershell
docker compose -f .\tools\fixtures\openclaw-test\compose.yml --profile scenario-1 pull
docker compose -f .\tools\fixtures\openclaw-test\compose.yml --profile scenario-1 up -d
```

| Profile | Host port | Behavior |
|---|---|---|
| `scenario-1` | 18801 | Feishu channel uses deliberately invalid credentials |
| `scenario-2` | 18802 | OpenClaw config is invalid, Gateway cannot start |
| `scenario-3` | 18803 | Gateway healthy; fixture reports a tool failure loop |
| `scenario-4` | 18804 | Gateway healthy; fixture reports a stuck subagent |

The test driver posts `channel_error`/`startup_failure`/`tool_loop`/
`subagent_stuck` to the mock server, publishes a template diagnosis after two
seconds, and completes the repair command after confirmation.

Scenarios 3 and 4 are deterministic fixture telemetry, not evidence that a real
model produced those failures. Scenarios 1 and 2 include real OpenClaw config
faults.

Each test run must use a fresh container. Recreating the container resets its
state from the image seed.

Stop and remove:

```powershell
docker compose -f .\tools\fixtures\openclaw-test\compose.yml --profile scenario-1 down -v
```
