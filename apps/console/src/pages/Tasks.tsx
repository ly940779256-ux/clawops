import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { KIND_LABEL, type TaskStatus } from "@clawops/contract";
import { api, usePolling } from "../api";
import { useTaskAction } from "../useTaskAction";
import {
  auditKindLabel,
  formatPercent,
  formatTime,
  STATUS_LABEL,
} from "../lib";
import { CaseList, TaskPanel } from "../components/TaskPanel";
import { TaskStatusNotice } from "../components/TaskStatusNotice";
import {
  Card,
  Empty,
  ErrorNotice,
  EvidenceLine,
  LoadingNotice,
  PageHeader,
  StatusBadge,
  TextLink,
} from "../ui";

const FILTERS: { value: "" | TaskStatus; label: string }[] = [
  { value: "notified", label: "告警中" },
  { value: "pending_confirm", label: "待确认" },
  { value: "", label: "全部" },
  { value: "executing", label: "执行中" },
  { value: "succeeded", label: "已修复" },
  { value: "recovered", label: "已恢复" },
  { value: "failed", label: "失败" },
];

export function TasksPage() {
  const [filter, setFilter] = useState<"" | TaskStatus>("pending_confirm");
  const { data, error, refresh } = usePolling(
    () => api.tasks(filter || undefined),
    { intervalMs: 4000, deps: [filter] },
  );

  return (
    <div>
      <PageHeader title="任务中心" description="诊断、确认与修复任务" />
      <div role="group" aria-label="任务筛选" className="mb-4 flex flex-wrap gap-2">
        {FILTERS.map((item) => (
          <button
            key={item.label}
            type="button"
            aria-pressed={filter === item.value}
            onClick={() => setFilter(item.value)}
            className={`min-h-11 rounded-full border px-4 text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 focus-visible:ring-offset-2 focus-visible:ring-offset-ink ${
              filter === item.value
                ? "border-accent bg-accent/15 text-accent"
                : "border-line text-slate-300 hover:bg-white/5"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>
      {error ? <ErrorNotice message={error} onRetry={refresh} /> : null}
      {!data && !error ? <LoadingNotice /> : null}
      {data && data.length === 0 ? (
        <Empty
          action={
            filter ? (
              <button
                type="button"
                onClick={() => setFilter("")}
                className="min-h-11 rounded-lg border border-line px-4 text-sm text-slate-200 hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
              >
                查看全部任务
              </button>
            ) : undefined
          }
        >
          {filter
            ? "当前筛选下没有任务。"
            : "还没有任务。故障触发后会自动生成诊断任务。"}
        </Empty>
      ) : null}
      <div className="grid gap-3 lg:grid-cols-2">
        {data?.map((task) => (
          <Link
            key={task.task_id}
            to={`/tasks/${task.task_id}`}
            className="group block min-w-0 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 focus-visible:ring-offset-2 focus-visible:ring-offset-ink"
          >
            <Card className="h-full transition group-hover:border-accent/60">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <span className="min-w-0 break-all font-mono text-xs text-slate-400">
                  {KIND_LABEL[task.signature.kind]} · {task.task_id}
                </span>
                <StatusBadge status={task.status} />
              </div>
              <div className="mt-2 break-words text-base font-semibold text-white">
                {task.card?.title ?? STATUS_LABEL[task.status]}
              </div>
              <div className="mt-1 break-words text-sm text-slate-400">
                {task.card?.reason ?? task.signature.detail}
              </div>
              {task.evidence ? (
                <div className="mt-3">
                  <EvidenceLine
                    sampleSize={task.evidence.sample_size}
                    successRate={task.evidence.success_rate}
                    confidence={task.evidence.confidence}
                  />
                </div>
              ) : null}
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
                <span className="min-w-0 break-all font-mono">
                  {task.instance_id}
                </span>
                <span className="tabular-nums">
                  更新于 {formatTime(task.updated_ts)}
                </span>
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
  const { data, error, refresh, mutate } = usePolling(() => api.task(id), {
    intervalMs: 3000,
    deps: [id],
  });
  const action = useTaskAction(
    id,
    (task) =>
      mutate((previous) => (previous ? { ...previous, ...task } : previous)),
    refresh,
  );

  return (
    <div>
      <PageHeader
        title="任务详情"
        description={
          <span className="break-all font-mono text-xs text-slate-400">{id}</span>
        }
        action={
          <TextLink to="/tasks" muted>
            ← 返回任务中心
          </TextLink>
        }
      />
      {error ? <ErrorNotice message={error} onRetry={refresh} /> : null}
      {!data && !error ? <LoadingNotice /> : null}
      {data ? (
        <div className="grid gap-4 xl:grid-cols-3">
          <div className="min-w-0 space-y-4 xl:col-span-2">
            <div className="flex flex-wrap items-center gap-3">
              <StatusBadge status={data.status} />
              <span className="text-xs tabular-nums text-slate-400">
                创建 {formatTime(data.created_ts)} · 更新{" "}
                {formatTime(data.updated_ts)}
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
                <p className="text-sm text-slate-400">
                  该任务还没有诊断卡片。
                </p>
              </Card>
            )}

            {action.error ? (
              <ErrorNotice
                message={action.error}
                onRetry={refresh}
                retryLabel="刷新状态"
                onDismiss={action.clearError}
              />
            ) : null}

            <TaskStatusNotice
              status={data.status}
              resultDetail={data.result_detail}
              verification={data.verification}
              showChecks
            />

            {data.status === "pending_confirm" ? (
              <Card>
                <div
                  className="flex flex-col gap-3 sm:flex-row"
                  aria-busy={action.pending !== null}
                >
                  <button
                    type="button"
                    disabled={action.pending !== null}
                    onClick={() => void action.act("confirm")}
                    className="min-h-12 rounded-lg bg-accent px-4 py-2 text-sm font-medium text-ink transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 focus-visible:ring-offset-2 focus-visible:ring-offset-ink disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400"
                  >
                    {action.pending === "confirm"
                      ? "正在确认…"
                      : "确认修复（在你的机器上执行）"}
                  </button>
                  <button
                    type="button"
                    disabled={action.pending !== null}
                    onClick={() => void action.act("reject")}
                    className="min-h-12 rounded-lg border border-line px-4 py-2 text-sm font-medium text-slate-200 transition hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 focus-visible:ring-offset-2 focus-visible:ring-offset-ink disabled:cursor-not-allowed disabled:border-slate-700 disabled:text-slate-500"
                  >
                    {action.pending === "reject" ? "正在取消…" : "暂不处理"}
                  </button>
                </div>
                <p className="mt-2 text-xs text-slate-400">
                  确认后只会在该实例所在机器上执行修复，不影响其他实例。
                </p>
              </Card>
            ) : null}

            <Card>
              <h3 className="mb-3 text-sm font-semibold text-slate-300">审计链</h3>
              {data.audits.length === 0 ? (
                <p className="text-sm text-slate-400">暂无审计记录。</p>
              ) : (
                <div className="space-y-3">
                  {data.audits.map((entry) => (
                    <div
                      key={entry.id}
                      className="min-w-0 border-l-2 border-line pl-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                        <span className="font-mono">{auditKindLabel(entry.kind)}</span>
                        <span className="tabular-nums">{formatTime(entry.ts)}</span>
                      </div>
                      <div className="mt-1 break-words text-sm text-slate-200">
                        {entry.summary}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>

          <div className="min-w-0 space-y-4">
            <Card>
              <div className="text-xs text-slate-400">同类病例</div>
              <div className="mt-2 text-2xl font-bold tabular-nums text-white">
                {data.coach.sample_size}
              </div>
              <div className="mt-1 text-xs text-slate-400">
                {data.coach.sample_size === 0
                  ? "暂无历史病例，使用模板诊断"
                  : `成功率 ${formatPercent(data.coach.success_rate)}`}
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
