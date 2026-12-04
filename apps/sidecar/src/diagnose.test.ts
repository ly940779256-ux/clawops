import assert from "node:assert/strict";
import test from "node:test";
import { templateCard } from "@clawops/contract";
import { diagnosisInternals } from "./diagnose.ts";

const channelSignature = {
  fingerprint: "channel:feishu:token-expired",
  kind: "channel" as const,
  subject: "feishu",
  detail: "token expired",
};

const subagentSignature = {
  fingerprint: "subagent:sub-1:idle-tokens",
  kind: "subagent" as const,
  subject: "sub-1",
  detail: "idle",
};

test("parses a fenced JSON card and enforces the allowed action", () => {
  const template = templateCard(channelSignature);
  const card = diagnosisInternals.parseCardText(
    '```json\n{"title":"渠道掉线","reason":"授权过期","impact":"收不到消息","suggestion":"重新授权","risk":"low","action":"reconnect_channel","action_params":{"channel":"错误的渠道"}}\n```',
    channelSignature,
    template,
  );
  assert.ok(card);
  assert.equal(card.action, "reconnect_channel");
  assert.deepEqual(card.action_params, template.action_params);
});

test("never lowers the template risk level", () => {
  const template = templateCard(subagentSignature);
  const card = diagnosisInternals.parseCardText(
    JSON.stringify({
      title: "后台任务卡住",
      reason: "持续消耗",
      impact: "费用上升",
      suggestion: "终止",
      risk: "low",
      action: "kill_subagent",
      action_params: { subagent_id: "sub-1" },
    }),
    subagentSignature,
    template,
  );
  assert.ok(card);
  assert.equal(card.risk, "high");
});

test("rejects invalid JSON and mismatched actions", () => {
  const template = templateCard(channelSignature);
  assert.equal(diagnosisInternals.parseCardText("not json", channelSignature, template), null);
  const mismatched = diagnosisInternals.parseCardText(
    JSON.stringify({
      title: "x",
      reason: "x",
      impact: "x",
      suggestion: "x",
      risk: "low",
      action: "kill_subagent",
      action_params: {},
    }),
    channelSignature,
    template,
  );
  assert.equal(mismatched, null);
});

test("extracts assistant text and usage", () => {
  const message = {
    role: "assistant",
    model: "deepseek-flash",
    content: [
      { type: "thinking", thinking: "hidden" },
      { type: "text", text: '{"title":"x"}' },
    ],
    usage: {
      input: 100,
      output: 20,
      cost: { total: 0.0012 },
    },
  };
  assert.equal(diagnosisInternals.assistantContent(message), '{"title":"x"}');
  assert.deepEqual(diagnosisInternals.usageOf(message), {
    model: "deepseek-flash",
    input_tokens: 100,
    output_tokens: 20,
    estimated_cost_usd: 0.0012,
  });
});
