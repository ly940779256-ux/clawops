import { useState } from "react";
import { useParams } from "react-router-dom";
import { api, formatTime, usePolling } from "../api";
import { CaseList, TaskPanel } from "../components/TaskPanel";
import { ErrorNotice, StatusBadge } from "../ui";

export function ConfirmPage() {
  const { taskId = "" } = useParams();
  const { data, error, refresh } = usePolling(() => api.task(taskId), 3000);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const act = async (kind: "confirm" | "reject") => {
    setBusy(true);
    setActionError(null);
    try {
      if (kind === "confirm") await api.confirm(taskId);
      else await api.reject(taskId);
      refresh();
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : "操作失败");
      refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-ink px-4 py-6 text-slate-100">
      <div className="mx-auto max-w-xl">
        <div className="mb-5 text-center">
          <div className="text-xl font-bold text-white">ClawOps</div>
          <div className="mt-1 text-xs text-slate-400">
            这条修复只会在你自己的机器上执行
          </div>
        </div>

        {error ? <ErrorNotice message={error} onRetry={refresh} /> : null}
        {actionError ? <ErrorNotice message={actionError} /> : null}
        {!data ? (
          <p className="text-center text-sm text-slate-400">加载中…</p>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <StatusBadge status={data.status} />
              <span className="text-xs text-slate-500">
                更新于 {formatTime(data.updated_ts)}
              </span>
            </div>

            {data.card ? (
              <TaskPanel
                card={data.card}
                evidence={data.evidence}
                engine={data.engine}
              />
            ) : (
              <div className="rounded-xl border border-line bg-panel p-4 text-sm text-slate-300">
                诊断还在进行，请稍后刷新。
              </div>
            )}

            {data.status === "pending_confirm" ? (
              <div className="space-y-3">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void act("confirm")}
                  className="min-h-16 w-full rounded-xl bg-accent px-4 py-3 text-lg font-semibold text-ink disabled:bg-slate-700"
                >
                  确认修复
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void act("reject")}
                  className="min-h-14 w-full rounded-xl border border-line px-4 py-3 text-base text-slate-200 disabled:text-slate-500"
                >
                  暂不处理
                </button>
              </div>
            ) : null}

            {data.status === "executing" || data.status === "confirmed" ? (
              <div className="rounded-xl border border-sky-500/40 bg-sky-500/10 p-4 text-sm text-sky-200">
                已确认，边车正在你的机器上执行修复并自检。
              </div>
            ) : null}

            {data.status === "succeeded" ? (
              <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 text-sm text-emerald-200">
                <div className="font-medium">修复完成并通过自检</div>
                {data.result_detail ? (
                  <div className="mt-1 text-xs">{data.result_detail}</div>
                ) : null}
              </div>
            ) : null}

            {data.status === "failed" ? (
              <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-200">
                <div className="font-medium">修复失败</div>
                {data.result_detail ? (
                  <div className="mt-1 text-xs">{data.result_detail}</div>
                ) : null}
              </div>
            ) : null}

            {data.status === "cancelled" ? (
              <div className="rounded-xl border border-line bg-panel p-4 text-sm text-slate-300">
                你已选择暂不处理，本次任务不会执行任何修复。
              </div>
            ) : null}

            {data.cases.length > 0 ? (
              <div className="rounded-xl border border-line bg-panel p-4">
                <div className="mb-2 text-xs text-slate-400">本次病例</div>
                <CaseList cases={data.cases} />
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
