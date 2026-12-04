import assert from "node:assert/strict";
import test from "node:test";
import { createPiDiagnosisAgent } from "./agent.ts";
import { loadConfig } from "./config.ts";

test("Pi diagnosis agent starts without tools or a live model call", () => {
  const agent = createPiDiagnosisAgent(loadConfig({}));
  assert.equal(agent.state.model.provider, "deepseek");
  assert.equal(agent.state.model.id, "deepseek-flash");
  assert.equal(agent.state.tools.length, 0);
  assert.equal(agent.state.isStreaming, false);
  assert.equal(typeof agent.beforeToolCall, "function");
});

test("Pi model selection is configurable", () => {
  const agent = createPiDiagnosisAgent(
    loadConfig({ CLAWOPS_MODEL: "deepseek-v4-pro" }),
  );
  assert.equal(agent.state.model.id, "deepseek-v4-pro");
});
