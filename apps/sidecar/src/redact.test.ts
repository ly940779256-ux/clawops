import assert from "node:assert/strict";
import test from "node:test";
import { redactEvidence, sanitize, sanitizeAttributes } from "./redact.ts";

const syntheticSecret = "synthetic-secret-value-123456";

test("redacts plain-text credentials", () => {
  assert.equal(sanitize(`token: ${syntheticSecret}`), "[redacted]");
  assert.equal(sanitize(`api_key=${syntheticSecret}`), "[redacted]");
  assert.equal(sanitize(`Bearer ${syntheticSecret}`), "Bearer [redacted]");
  assert.equal(sanitize(`sk-${syntheticSecret}`), "[redacted]");
});

test("redacts JSON and JavaScript object credentials", () => {
  assert.equal(
    sanitize(`{"token":"${syntheticSecret}"}`),
    '{"token":"[redacted]"}',
  );
  assert.equal(
    sanitize(`{"apiKey":"${syntheticSecret}"}`),
    '{"apiKey":"[redacted]"}',
  );
  assert.equal(
    sanitize(`{'password':'${syntheticSecret}'}`),
    "{'password':'[redacted]'}",
  );
});

test("redacts JWTs and URL credentials", () => {
  const jwt = `eyJhbGciOiJIUzI1NiJ9.${syntheticSecret}.${syntheticSecret}`;
  assert.equal(sanitize(jwt), "[redacted]");
  assert.equal(
    sanitize(`https://user:${syntheticSecret}@example.com/path`),
    "https://[redacted]@example.com/path",
  );
});

test("redacts local paths on supported platforms", () => {
  const backslash = String.fromCharCode(92);
  assert.equal(
    sanitize(["C:", "Users", "alice", "openclaw.json"].join(backslash)),
    "[path]",
  );
  assert.equal(sanitize("C:/Users/alice/openclaw.json"), "[path]");
  assert.equal(sanitize("/home/alice/openclaw.json"), "[path]");
  assert.equal(sanitize("/root/openclaw.json"), "[path]");
});

test("attributes are sanitized without changing numeric counters", () => {
  const attributes = sanitizeAttributes({
    config_path: "/home/alice/openclaw.json",
    secret: "sk-abcdef1234567890",
    fail_count: 6,
  });
  assert.equal(attributes.config_path, "[path]");
  assert.equal(attributes.secret, "[redacted]");
  assert.equal(attributes.fail_count, 6);
});

test("bounds evidence size and line length", () => {
  const evidence = redactEvidence(["a".repeat(300), "  ", "b", "c", "d", "e", "f"]);
  assert.equal(evidence.length, 5);
  assert.equal(evidence[0]?.length, 201);
  assert.ok(evidence[0]?.endsWith("…"));
  assert.ok(!evidence.includes(""));
});
