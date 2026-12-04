# Fault driver (test-only OpenClaw plugin)

This package is **not** part of ClawOps. It exists only so the end-to-end fault
drills in `tools/e2e/` can make a real OpenClaw agent produce the tool traffic
the ClawOps sidecar observes. Nothing here is installed into the demo
environment by `tools/env/up.ps1`, and no production code imports it.

It registers two tools through the official plugin SDK (`api.registerTool`);
OpenClaw's own agent loop decides when to call them, and the real
`clawops-agent` plugin forwards the resulting hooks.

| Tool          | Behaviour                                                                 |
| ------------- | ------------------------------------------------------------------------- |
| `fault_probe` | Always throws. Parameters include `skill`, so `after_tool_call` carries a skill name and the sidecar groups failures per skill + tool. |
| `fault_sleep` | Sleeps for the requested number of seconds (abort-aware), then returns.    |

`openclaw.plugin.json` declares both names in `contracts.tools`, so OpenClaw can
discover the tools without loading the runtime.

## How it is loaded

`tools/e2e/lib/stack.mjs` writes a throwaway `openclaw.json` that points
`plugins.load.paths` at this directory plus `apps/agent-plugin`, and enables the
plugin in `plugins.entries`. Two settings matter:

- `tools.toolSearch: false` — with Tool Search left on (the OpenClaw default for
  embedded runs) plugin tools are *deferred*: a direct `fault_probe` call is
  rejected with `Tool fault_probe is deferred and not directly callable`. That
  is a policy error, not a tool failure, so the drill would prove nothing.
- `plugins.entries.clawops-agent.hooks.allowConversationAccess: true` — without
  it OpenClaw blocks the `llm_output` hook for this non-bundled plugin
  (`typed hook "llm_output" blocked because non-bundled plugins need
  conversation access`), and the sub-agent token accounting never happens.

## `model-stub.mjs`

A zero-dependency OpenAI-compatible endpoint. The generated config registers it
as `models.providers.faultdrive` (`api: "openai-completions"`, `baseUrl:
http://127.0.0.1:<port>/v1`), so OpenClaw's real agent loop, tool runtime,
sub-agent manager and hooks all run unchanged; only the model replies are
scripted.

```
node model-stub.mjs --port 18801 --scenario skill-loop --failures 5 --skill daily-report
node model-stub.mjs --port 18801 --scenario subagent-stuck --child-seconds 90
```

| Scenario        | What the scripted model does                                                                 |
| --------------- | -------------------------------------------------------------------------------------------- |
| `skill-loop`    | Calls `fault_probe` `--failures` times (each with a new `attempt`, so the repeat guard does not kick in), then answers with text. |
| `subagent-stuck`| Calls `sessions_spawn`, then for the child session: one `fault_sleep`, then `sessions_yield` with `waitFor: "message"`. The child turn ends (emitting `llm_output`/usage) but the run stays registered and paused. |
| `passthrough`   | Answers with text only; useful to smoke-test the stack.                                      |

`GET /health` reports the active scenario and request counters.
