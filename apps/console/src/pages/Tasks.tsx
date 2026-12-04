import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import type { TaskStatus } from "@clawops/contract";
import {
  api,
  formatTime,
  STATUS_LABEL,
  usePolling,
} from "../api";
import { CaseList, TaskPanel } from "../components/TaskPanel";
import {
  Card,
  Empty,
  ErrorNotice,
  PageHeader,
  StatusBadge,
} from "../ui";

const FILTERS: { value: "" | TaskStatus; label: string }[] = [
  { value: "pending_confirm", label: "待确认" },
  { value: "", label: "全部" },
  { value: "executing", label: "进行中" },
  { value: "succeeded", label: "已修复" },
  { value: "failed", label: "失败" },
];

export function TasksPage() {
  const [filter, setFilter] = useState<"" | TaskStatus>("pending_confirm");
  const { data, error, loading, refresh } = usePolling(
    () => api.tasks(filter || undefined),
    4000,
  );

  return (
    <div>
      <PageHeader title="任务中心" description="诊断、确认与修复任务" />
      <div className="mb-4 flex flex-wrap gap-2">
        {FILTERS.map((item) => (
          <button
            key={item.label}
            type="button"
            onClick={() => setFilter(item.value)}
            className={`rounded-full border px-3 py-1.5 text-xs ${
              filter === item.value
                ? "border-accent bg-accent/15 text-accent"
                : "border-line text-slate-400"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>
      {error ? <ErrorNotice message={error} onRetry={refresh} /> : null}
      {loading && !data ? <p className="text-sm text-slate-400">加载中…</p> : null}
      {data && data.length === 0 ? (
        <Empty>当前没有符合条件的任务。</Empty>
      ) : null}
      <div className="grid gap-3 lg:grid-cols-2">
        {data?.map((task) => (
          <Link key={task.task_id} to={`/tasks/${task.task_id}`} className="block">
            <Card className="h-full transition hover:border-accent/60">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-xs text-slate-500">
                  {task.signature.kind} · {task.task_id}
                </span>
                <StatusBadge status={task.status} />
              </div>
              <div className="mt-2 text-base font-semibold text-white">
                {task.card?.title ?? STATUS_LABEL[task.status]}
              </div>
              <div className="mt-1 text-sm text-slate-400">
                {task.card?.reason ?? task.signature.detail}
              </div>
              {task.evidence ? (
                <div className="mt-3 text-xs text-sky-300">
                  {task.evidence.sample_size} 个类似病例，成功率{" "}
                  {task.evidence.success_rate === null
                    ? "—"
                    : `${(task.evidence.success_rate * 100).toFixed(1)}%`}
                </div>
              ) : null}
              <div className="mt-3 text-xs text-slate-500">
                更新于 {formatTime(task.updated_ts)}
              </div>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  );
}

export function TaskDetailPage() {
  const { id = "" } = useParams();
  const { data, error, loading, refresh } = usePolling(
    () => api.task(id),
    3000,
  );
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const act = async (kind: "confirm" | "reject") => {
    setBusy(true);
    setActionError(null);
    try {
      if (kind === "confirm") await api.confirm(id);
      else await api.reject(id);
      refresh();
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : "操作失败");
      refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="任务详情"
        description={id}
        action={
          <Link to="/tasks" className="text-sm text-accent">
            返回任务中心
          </Link>
        }
      />
      {error ? <ErrorNotice message={error} onRetry={refresh} /> : null}
      {actionError ? <ErrorNotice message={actionError} /> : null}
      {loading && !data ? <p className="text-sm text-slate-400">加载中…</p> : null}
      {data ? (
        <div className="grid gap-4 xl:grid-cols-3">
          <div className="space-y-4 xl:col-span-2">
            <div className="flex flex-wrap items-center gap-3">
              <StatusBadge status={data.status} />
              <span className="text-xs text-slate-500">
                创建 {formatTime(data.created_ts)} · 更新 {formatTime(data.updated_ts)}
              </span>
            </div>
            {data.card ? (
              <TaskPanel
                card={data.card}
                evidence={data.evidence}
                engine={data.engine}
              />
            ) : (
              <Card>
                <p className="text-sm text-slate-300">诊断进行中，请稍候。</p>
              </Card>
            )}

            {data.status === "pending_confirm" ? (
              <Card>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void act("confirm")}
                    className="min-h-12 rounded-lg bg-accent px-4 py-2 font-medium text-ink disabled:bg-slate-700"
                  >
                    确认修复（在你的机器上执行）
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void act("reject")}
                    className="min-h-12 rounded-lg border border-line px-4 py-2 text-slate-200 disabled:text-slate-500"
                  >
                    暂不处理
                  </button>
                </div>
              </Card>
            ) : null}

            {data.result_detail ? (
              <Card>
                <div className="text-xs text-slate-400">执行结果</div>
                <div className="mt-1 text-sm text-slate-200">{data.result_detail}</div>
                {data.verification ? (
                  <div className="mt-3 space-y-1 text-xs text-slate-400">
                    {data.verification.checks.map((check) => (
                      <div key={check.name}>
                        {check.ok ? "通过" : "未通过"} · {check.name}
                        {check.detail ? `：${check.detail}` : ""}
                      </div>
                    ))}
                  </div>
                ) : null}
              </Card>
            ) : null}

            <Card>
              <h3 className="mb-3 text-sm font-semibold text-slate-300">审计链</h3>
              <div className="space-y-3">
                {data.audits.map((entry) => (
                  <div key={entry.id} className="border-l-2 border-line pl-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                      <span className="font-mono">{entry.kind}</span>
                      <span>{formatTime(entry.ts)}</span>
                    </div>
                    <div className="mt-1 text-sm text-slate-200">{entry.summary}</div>
                  </div>
                ))}
              </div>
            </Card>
          </div>

          <div className="space-y-4">
            <Card>
              <div className="text-xs text-slate-400">同类病例</div>
              <div className="mt-2 text-2xl font-bold text-white">
                {data.coach.sample_size}
              </div>
              <div className="mt-1 text-xs text-slate-400">
                成功率{" "}
                {data.coach.success_rate === null
                  ? "—"
                  : `${(data.coach.success_rate * 100).toFixed(1)}%`}
              </div>
            </Card>
            <Card>
              <h3 className="mb-2 text-sm font-semibold text-slate-300">本次病例</h3>
              <CaseList cases={data.cases} />
            </Card>
          </div>
        </div>
      ) : null}
    </div>
  );
}

