import assert from "node:assert/strict";
import test from "node:test";
import { FaultCollector, type HookEnvelope } from "./collector.ts";

function envelope(hook: string, data: Record<string, unknown>): HookEnvelope {
  return { hook, instance_id: "test", ts: Date.now(), data };
}

test("tool failures become one skill_loop candidate per window", () => {
  let now = 0;
  const collector = new FaultCollector(() => now);
  for (let index = 0; index < 5; index += 1) {
    const candidates = collector.ingest(
      envelope("after_tool_call", {
        tool_name: "exec",
        skill: "daily-report",
        error: "synthetic failure",
      }),
    );
    assert.equal(candidates.length, index === 4 ? 1 : 0);
    if (index === 4) {
      assert.equal(candidates[0]?.signature.kind, "skill_loop");
      assert.equal(candidates[0]?.payload.occurrences, 5);
    }
  }
  assert.equal(
    collector.ingest(
      envelope("after_tool_call", {
        tool_name: "exec",
        skill: "daily-report",
        error: "synthetic failure",
      }),
    ).length,
    0,
  );

  now = 121_000;
  const next = collector.ingest(
    envelope("after_tool_call", {
      tool_name: "exec",
      skill: "daily-report",
      error: "synthetic failure",
    }),
  );
  assert.equal(next.length, 0);
});

test("channel failures create a channel candidate and update health", () => {
  const collector = new FaultCollector(() => 0);
  const candidates = collector.ingest(
    envelope("message_sent", {
      channel_id: "feishu",
      success: false,
      error: "HTTP 401 token expired",
    }),
  );
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0]?.signature.kind, "channel");
  assert.equal(candidates[0]?.payload.attributes.channel, "飞书");
  assert.deepEqual(collector.channelHealth(), [{ name: "feishu", ok: false }]);

  collector.ingest(
    envelope("message_sent", { channel_id: "feishu", success: true }),
  );
  assert.deepEqual(collector.channelHealth(), [{ name: "feishu", ok: true }]);
});

test("old subagents with growing token usage become stuck candidates once", () => {
  let now = 0;
  const collector = new FaultCollector(() => now);
  collector.ingest(
    envelope("subagent_spawned", {
      child_session_key: "sub-1",
      run_id: "run-1",
    }),
  );

  now = 100_000;
  collector.ingest(
    envelope("llm_output", {
      run_id: "run-1",
      usage: { total: 500 },
    }),
  );
  now = 200_000;
  assert.equal(collector.tick().length, 0);

  now = 310_000;
  const candidates = collector.tick();
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0]?.signature.kind, "subagent");
  assert.equal(candidates[0]?.payload.attributes.tokens_since_spawn, 500);
  assert.equal(collector.tick().length, 0);

  collector.ingest(
    envelope("subagent_ended", { target_session_key: "sub-1" }),
  );
  assert.equal(collector.tick().length, 0);
});
