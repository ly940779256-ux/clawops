import assert from "node:assert/strict";
import test from "node:test";
import { AttemptLimiter } from "./ratelimit.ts";

test("attempts beyond the limit are rejected until the window slides", () => {
  let now = 1_000;
  const limiter = new AttemptLimiter(2, 60_000, () => now);
  assert.equal(limiter.allow("ip|alice"), true);
  assert.equal(limiter.allow("ip|alice"), true);
  assert.equal(limiter.allow("ip|alice"), false);
  assert.equal(limiter.allow("ip|bob"), true);
  now += 59_000;
  assert.equal(limiter.allow("ip|alice"), false);
  now += 2_000;
  assert.equal(limiter.allow("ip|alice"), true);
});

test("reset clears a single key", () => {
  const limiter = new AttemptLimiter(1, 60_000);
  assert.equal(limiter.allow("ip|alice"), true);
  assert.equal(limiter.allow("ip|alice"), false);
  limiter.reset("ip|alice");
  assert.equal(limiter.allow("ip|alice"), true);
});
