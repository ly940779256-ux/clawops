import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../i18n.tsx";
import { TaskStatusNotice } from "./TaskStatusNotice.tsx";

function render(props: Parameters<typeof TaskStatusNotice>[0]): string {
  return renderToStaticMarkup(
    createElement(
      I18nProvider,
      null,
      createElement(TaskStatusNotice, props),
    ),
  );
}

test("TaskStatusNotice renders nothing while waiting for confirmation", () => {
  assert.equal(render({ status: "pending_confirm" }), "");
});

test("TaskStatusNotice renders executing, failed and cancelled feedback", () => {
  assert.match(render({ status: "executing" }), /正在执行修复/);

  const failed = render({ status: "failed", resultDetail: "边车超时" });
  assert.match(failed, /修复失败/);
  assert.match(failed, /边车超时/);

  const cancelled = render({ status: "cancelled" });
  assert.match(cancelled, /任务已取消/);
  assert.match(cancelled, /不会在你的机器上执行/);
});

test("TaskStatusNotice renders success with verification checks", () => {
  const html = render({
    status: "succeeded",
    resultDetail: "渠道已重连",
    showChecks: true,
    verification: {
      ok: true,
      gateway_ok: true,
      elapsed_ms: 1200,
      checks: [{ name: "gateway", ok: true, detail: "健康" }],
    },
  });
  assert.match(html, /修复完成并通过自检/);
  assert.match(html, /渠道已重连/);
  assert.match(html, /gateway/);
  assert.match(html, /健康/);
});

test("TaskStatusNotice warns when self-check failed", () => {
  const html = render({
    status: "succeeded",
    verification: { ok: false, gateway_ok: false, elapsed_ms: 1, checks: [] },
  });
  assert.match(html, /自检未通过/);
  assert.match(html, /border-red-500\/40/);
});
