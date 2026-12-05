# Deterministic fault drills (real OpenClaw events)

`tools/e2e` turns the four ClawOps fault scenarios into repeatable drills. Each
drill starts a throwaway OpenClaw home, the real `clawops-agent` plugin, the real
ClawOps sidecar and a scripted model endpoint, then produces the fault with real
OpenClaw traffic — no hook is ever posted to the plugin by hand.

Nothing on ports 18790 / 4100 / 4200 is started or modified. The demo
environment under `tools/env/runtime` is never opened.

## Prerequisites

- OpenClaw `2026.12.1` on `PATH` (`openclaw --version`), Node.js 22+ (the drills
  use the built-in `WebSocket` global).
- Repository dependencies installed (`npm install` at the repo root): the drills
  run the sidecar through the workspace `tsx`.
- Optional cloud confirmation expects an already running cloud: `npm run
  dev:mock` (port 4200) or `npm run dev:cloud` (port 4100). The drills never
  start it; without it they fall back to the sidecar outbox.
- The Feishu channel drill uses the installed `@openclaw/feishu` extension from
  `tools/env/runtime/state/extensions/feishu`; override it with
  `--feishu-plugin <path>`. It writes test-only fake credentials and an invalid
  target, so no real Feishu account or conversation is used. `--channel-name
  telegram` remains available as the bundled fallback.
- Network access for the Feishu channel drill: the invalid app credentials are
  rejected by Feishu's API. Offline, the send still fails, but the timing of the
  `message_sent` hook differs.

## Quick start

```bash
# 1. skill_loop: five real failing tool calls in one agent turn
node tools/e2e/run.mjs skill-loop

# 2. subagent: a real sub-agent kept busy past the 300s threshold, then aborted
node tools/e2e/run.mjs subagent-stuck --wait-seconds 340

# detection + confirmation + real repair + self-check
node tools/e2e/run.mjs skill-loop --cloud-url http://127.0.0.1:4100 --require-cloud --confirm
node tools/e2e/run.mjs subagent-stuck --cloud-url http://127.0.0.1:4100 --require-cloud --confirm --wait-seconds 340

# 3. channel: real outbound send through a channel with a broken token
node tools/e2e/run.mjs channel

# 4. config: invalid openclaw.json plus a stopped Gateway
node tools/e2e/run.mjs config

# all four against one stack (config last, ~9-10 minutes on a loaded machine)
node tools/e2e/run.mjs all --cloud-url http://127.0.0.1:4100 --require-cloud
```

PowerShell works the same way (`node tools/e2e/run.mjs skill-loop`).

Useful flags:

| Flag                | Default                 | Meaning                                                          |
| ------------------- | ----------------------- | ---------------------------------------------------------------- |
| `--cloud-url`       | `http://127.0.0.1:4200` | Where the sidecar uplinks and where task confirmation is read. `none` disables it and relies on the sidecar outbox. |
| `--require-cloud`   | off                     | Fail the run if the cloud API cannot confirm the fault task.     |
| `--confirm`         | off                     | Confirm the task through the cloud API, let the real sidecar run the repair, and require `succeeded`. |
| `--gateway-port`    | `18795`                 | Throwaway Gateway port.                                          |
| `--sidecar-port`    | `18796`                 | Throwaway sidecar port.                                          |
| `--stub-port`       | `18801`                 | Scripted model endpoint.                                         |
| `--instance-id`     | `e2e-<timestamp>`       | Instance id used by the plugin and the sidecar.                  |
| `--wait-seconds`    | `330`                   | Upper bound for the subagent drill (the sidecar threshold is 300s) |
| `--child-seconds`   | `90`                    | How long the child stays busy before it pauses                   |
| `--failures`        | `5`                     | `fault_probe` failures per skill-loop turn                       |
| `--skill`           | `daily-report`          | Skill name reported by `fault_probe`                             |
| `--openclaw`        | `openclaw` (from PATH)  | OpenClaw CLI to run                                              |
| `--keep`            | off                     | Keep the generated OpenClaw home, logs and sidecar outbox       |

Each run prints a summary such as:

```
[e2e] summary
  skill-loop      kind=skill_loop via=cloud subject=daily-report task=t-b31095f9 status=pending_confirm
  channel         kind=channel via=cloud subject=feishu task=t-77535df3 status=pending_confirm
  subagent-stuck  kind=subagent via=cloud subject=agent:main:subagent:35673b6f-... task=t-cc14c7c7 status=pending_confirm abort=aborted
  config          kind=config via=cloud subject=openclaw.json task=t-68efbd36 status=diagnosing
  cloud API: http://127.0.0.1:4100 (reachable)
  work dir: C:\Users\...\clawops-e2e-1796377966629 (removed)
```

When a fault is confirmed from the outbox instead of the cloud, the summary also
prints `occurrences`, and for the sub-agent drill `tokens` and `age` (taken from
the fault payload, e.g. `tokens=1376 age=301s`). The cloud task row carries the
signature but not those attributes.

`via=cloud` means the task was read back from `GET <cloud>/api/tasks`.
`via=outbox` means the cloud was unavailable and the fault was confirmed from
`<work-dir>/sidecar/outbox.jsonl` (the sidecar keeps unacknowledged events
there). A run with `--require-cloud` fails unless the cloud path succeeds.

## How each fault is produced

All four faults go through `apps/agent-plugin` → sidecar unchanged. The sidecar's
own thresholds are what fire: 5 failures in 120s per skill+tool, a 300s-old
sub-agent with token growth, and `message_sent success=false`.

### skill-loop

Chain: scripted model → real agent turn → `fault_probe` executes and throws →
OpenClaw `after_tool_call` (with `error` and `params.skill`) → `clawops-agent`
forwards it → `FaultCollector` counts 5 failures for `daily-report:fault_probe`
inside 120s → `skill_loop` fault.

The scripted model calls `fault_probe` five times, each with a different
`attempt` value. Real failures land within ~1s, well inside the sidecar's 120s
window, so the fault carries `occurrences=5`.

### subagent-stuck

Chain: scripted model → `sessions_spawn` (core tool) → `subagent_spawned`
(`child_session_key`, `run_id`) → child turn runs `fault_sleep`, then
`sessions_yield` with `waitFor: "message"`. The yield ends the child *turn*
(so OpenClaw emits `llm_output` with usage for the child run) while the run stays
registered and paused. The sidecar's periodic tick then sees a sub-agent older
than 300s with `tokens > 0` and a token within the last 300s, and emits the
`subagent` fault.

After the fault is observed the drill calls the Gateway WebSocket method
`sessions.abort` with the child session key and run id. Aborting a *dormant*
(paused) child requires `operator.admin`; the script's shared-token connection
requests the full operator scope set. The abort result (`status: "aborted"`,
`abortedRunId`) is printed in the summary.

### channel

Chain: `openclaw message send --channel feishu` (the test-only
`@openclaw/feishu` extension, fake `cli_invalid_test_only` credentials) →
Feishu rejects the app authorization → core's outbound delivery queue settles
as failed → core emits `message_sent` with `success: false` →
`clawops-agent` forwards it → the sidecar emits a `channel` fault on the first
failure.

Two timing facts are worth knowing: the CLI exits non-zero immediately with the
401, but the `message_sent` hook can arrive 20–40 seconds later through the
delivery-queue recovery path, and its `error` text is that recovery message
(`delivery state is unknown_after_send; ...`), not the raw 401. As a result, a
sidecar rule that looks for token/auth keywords in the hook error sees the
generic bucket, not `token expired`. The fault kind and subject are unaffected.

### config

Chain: the sidecar polls `inspectOpenClawConfig` every `CLAWOPS_PROBE_MS` (5s).
The drill writes truncated JSON to the configured `openclaw.json` and stops the
Gateway; the next probe fails `JSON.parse` and reports a `config` fault
(`subject=openclaw.json`, severity `critical`). The original config is restored
when the drill finishes.

## Known limitations

- **Test-only plugin.** `tools/fixtures/fault-driver` is a real plugin loaded via
  `plugins.load.paths`, but it exists only for these drills. It is not installed
  into the demo environment and no production package depends on it.
- **Test-only model.** OpenClaw needs a model to run an agent turn. The drills
  register a scripted OpenAI-compatible endpoint (`models.providers.faultdrive`).
  The loop, tool runtime, sub-agent manager and hooks are untouched OpenClaw
  code; only the model's replies are scripted.
- **Two OpenClaw settings are required** in the drill config, both documented
  OpenClaw behaviour: `tools.toolSearch: false` (otherwise plugin tools are
  deferred behind `dispatch_action`, and a direct call fails with a policy error
  instead of the tool's own error) and
  `plugins.entries.clawops-agent.hooks.allowConversationAccess: true` (otherwise
  OpenClaw blocks the `llm_output` hook for this non-bundled plugin, so no token
  usage is reported).
- **Feishu is an external test plugin.** The drill loads the installed
  `@openclaw/feishu` extension from the demo environment by default. Without it,
  pass `--feishu-plugin`, or explicitly use the bundled Telegram fallback with
  `--channel-name telegram`. Both produce the same hook shape:
  `message_sent { success: false }`.
- **Sub-agent timing window.** The sidecar only reports a stuck sub-agent when
  its tick lands between 300s of age and 300s after the last token. The default
  `--child-seconds 90` leaves a ~90s window; the sidecar probes every 5s.
- **Aborting a dormant child.** `sessions.abort` on a paused child requires
  `operator.admin`; a read/write-only operator gets
  `Unauthorized dormant subagent Stop`. Aborting a dormant child may not emit
  `subagent_ended`, so the sidecar's record can linger — it is marked emitted and
  cannot produce a second fault.
- **Boot noise.** The sidecar starts before the Gateway, so the outbox usually
  contains one `gateway_down` fault from startup. It is unrelated to the four
  scenarios and is not counted by the drills.
- **Cloud optional.** Without a reachable cloud the sidecar keeps events in its
  outbox; the drills still confirm the fault but cannot show a task id. Use
  `--require-cloud` when a task row is the acceptance criterion. Against the real
  cloud, each run creates a disposable user and a paired instance through the
  onboarding API, then reuses that session cookie and instance token.
- **No attach mode.** The drills always own their Gateway config because the
  fixture plugin, scripted provider and `toolSearch` setting must be present at
  startup. Pointing them at an already running demo Gateway would require
  patching and restarting that Gateway (and would collide with 18790).

## Troubleshooting

- `timed out ... waiting for gateway /health` — the Gateway log is at
  `<work-dir>/logs/gateway.log`; a wrong `--openclaw` path or a busy port is the
  usual cause.
- `typed hook "llm_output" blocked ...` in the Gateway log — the
  `allowConversationAccess` block is missing (the drill config always sets it;
  this appears if the config was edited by hand).
- `Tool fault_probe is deferred and not directly callable` — `tools.toolSearch`
  is not `false`.
- No `subagent` fault: check `<work-dir>/logs/model-stub.log` for the child
  turn. If the child never yielded, it ran as one long turn and no `llm_output`
  was emitted before the sidecar threshold.
- `sessions.abort` returns `no-active-run` — the run finished before the abort.
  Re-run with a larger `--child-seconds` or a smaller `--wait-seconds`.
- The channel drill times out with `UND_ERR_CONNECT_TIMEOUT` — the external channel
  API is unreachable, so OpenClaw never emits the terminal delivery hook. Configure `HTTPS_PROXY` /
  `HTTP_PROXY` and `NO_PROXY=127.0.0.1,localhost` for the drill process; on Node
  versions that support environment proxies, also set `NODE_USE_ENV_PROXY=1`.
  Keep the cloud URL on loopback and rerun the drill. This is a network prerequisite
  failure, not evidence that channel repair failed.
