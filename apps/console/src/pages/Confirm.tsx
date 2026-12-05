import { useParams } from "react-router-dom";
import { api, usePolling } from "../api";
import { LanguageToggle, useI18n } from "../i18n";
import { useTaskAction } from "../useTaskAction";
import { formatTime } from "../lib";
import { CaseList, TaskPanel } from "../components/TaskPanel";
import { TaskStatusNotice } from "../components/TaskStatusNotice";
import {
  ErrorNotice,
  LoadingNotice,
  StatusBadge,
  TextLink,
} from "../ui";

export function ConfirmPage() {
  const { locale, t } = useI18n();
  const { taskId = "" } = useParams();
  const { data, error, refresh, mutate } = usePolling(() => api.task(taskId), {
    intervalMs: 3000,
    deps: [taskId],
  });
  const action = useTaskAction(
    taskId,
    (task) =>
      mutate((previous) => (previous ? { ...previous, ...task } : previous)),
    refresh,
  );

  return (
    <div className="min-h-dvh bg-ink px-4 py-6 pb-[calc(1.5rem_+_env(safe-area-inset-bottom))] text-slate-100">
      <main className="mx-auto w-full max-w-xl">
        <div className="mb-3 flex justify-end">
          <LanguageToggle />
        </div>
        <header className="mb-6 text-center">
          <h1 className="text-xl font-bold text-white">ClawOps</h1>
          <div className="mt-1 text-xs text-slate-400">
            {t(
              "这条修复只会在你自己的机器上执行",
              "This repair runs only on your machine",
            )}
          </div>
        </header>

        {error ? (
          <ErrorNotice
            message={error}
            onRetry={refresh}
            retryLabel={t("重新加载", "Reload")}
          />
        ) : null}
        {error && !data ? (
          <p className="text-center text-sm text-slate-400">
            {t(
              "请确认链接完整，或回到控制台重新打开确认页。",
              "Check that the link is complete, or reopen this approval page from the console.",
            )}
          </p>
        ) : null}
        {!data && !error ? (
          <div className="flex justify-center">
            <LoadingNotice
              label={t("正在加载任务…", "Loading task…")}
            />
          </div>
        ) : null}

        {data ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <StatusBadge status={data.status} />
              <span className="text-xs tabular-nums text-slate-400">
                {t("更新于", "Updated")}{" "}
                {formatTime(data.updated_ts, locale)}
              </span>
            </div>
            <div className="break-all font-mono text-[11px] text-slate-400">
              {data.task_id} · {data.instance_id}
            </div>

            {data.card ? (
              <TaskPanel
                card={data.card}
                kind={data.signature.kind}
                subject={data.signature.subject}
                evidence={data.evidence}
                engine={data.engine}
              />
            ) : (
              <div className="rounded-xl border border-line bg-panel p-4 text-sm text-slate-300">
                {t(
                  "该任务还没有诊断卡片。",
                  "This task does not have a diagnosis card yet.",
                )}
              </div>
            )}

            {action.error ? (
              <ErrorNotice
                message={action.error}
                onRetry={refresh}
                retryLabel={t("刷新状态", "Refresh")}
                onDismiss={action.clearError}
              />
            ) : null}

            <TaskStatusNotice
              status={data.status}
              resultDetail={data.result_detail}
              verification={data.verification}
            />

            {data.status === "pending_confirm" ? (
              <section
                aria-label={t("确认操作", "Approval actions")}
                aria-busy={action.pending !== null}
                className="space-y-3"
              >
                <button
                  type="button"
                  disabled={action.pending !== null}
                  onClick={() => void action.act("confirm")}
                  className="flex min-h-14 w-full items-center justify-center rounded-xl bg-accent px-4 py-3 text-base font-semibold text-ink transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 focus-visible:ring-offset-2 focus-visible:ring-offset-ink disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
                >
                  {action.pending === "confirm"
                    ? t("正在确认…", "Approving…")
                    : t("确认修复", "Approve repair")}
                </button>
                <button
                  type="button"
                  disabled={action.pending !== null}
                  onClick={() => void action.act("reject")}
                  className="flex min-h-14 w-full items-center justify-center rounded-xl border border-slate-500 bg-slate-700 px-4 py-3 text-base font-semibold text-white transition hover:bg-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300/70 focus-visible:ring-offset-2 focus-visible:ring-offset-ink disabled:cursor-not-allowed disabled:border-slate-700 disabled:bg-slate-800 disabled:text-slate-500"
                >
                  {action.pending === "reject"
                    ? t("正在取消…", "Cancelling…")
                    : t("暂不处理", "Not now")}
                </button>
                <p className="text-center text-xs leading-5 text-slate-400">
                  {t(
                    "确认后边车只会在你的机器上执行修复；暂不处理不会做任何修改。",
                    "After approval, the sidecar repairs only your machine. Choosing Not now makes no changes.",
                  )}
                </p>
              </section>
            ) : null}

            {data.cases.length > 0 ? (
              <div className="rounded-xl border border-line bg-panel p-4">
                <div className="mb-2 text-xs text-slate-400">
                  {t("本次病例", "Cases for this task")}
                </div>
                <CaseList cases={data.cases} />
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="mt-8 text-center">
          <TextLink to="/" muted>
            {t("返回控制台总览", "Back to overview")}
          </TextLink>
        </div>
      </main>
    </div>
  );
}
