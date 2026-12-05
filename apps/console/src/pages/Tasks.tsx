import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import type { TaskStatus } from "@clawops/contract";
import { api, usePolling } from "../api";
import { useI18n } from "../i18n";
import { useTaskAction } from "../useTaskAction";
import {
  auditKindLabel,
  formatPercent,
  formatTime,
  kindLabel,
  localizeDiagnosisCard,
  STATUS_LABEL,
  STATUS_LABEL_EN,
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

const FILTERS: { value: "" | TaskStatus; zh: string; en: string }[] = [
  { value: "notified", zh: "告警中", en: "Alerting" },
  { value: "pending_confirm", zh: "待确认", en: "Awaiting approval" },
  { value: "", zh: "全部", en: "All" },
  { value: "executing", zh: "执行中", en: "Repairing" },
  { value: "succeeded", zh: "已修复", en: "Repaired" },
  { value: "recovered", zh: "已恢复", en: "Recovered" },
  { value: "failed", zh: "失败", en: "Failed" },
];

export function TasksPage() {
  const { locale, t } = useI18n();
  const [filter, setFilter] = useState<"" | TaskStatus>("pending_confirm");
  const { data, error, refresh } = usePolling(
    () => api.tasks(filter || undefined),
    { intervalMs: 4000, deps: [filter] },
  );

  return (
    <div>
      <PageHeader
        title={t("任务中心", "Tasks")}
        description={t(
          "诊断、确认与修复任务",
          "Diagnosis, approval, and repair tasks",
        )}
      />
      <div
        role="group"
        aria-label={t("任务筛选", "Task filters")}
        className="mb-4 flex flex-wrap gap-2"
      >
        {FILTERS.map((item) => (
          <button
            key={item.value || "all"}
            type="button"
            aria-pressed={filter === item.value}
            onClick={() => setFilter(item.value)}
            className={`min-h-11 rounded-full border px-4 text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 focus-visible:ring-offset-2 focus-visible:ring-offset-ink ${
              filter === item.value
                ? "border-accent bg-accent/15 text-accent"
                : "border-line text-slate-300 hover:bg-white/5"
            }`}
          >
            {locale === "en" ? item.en : item.zh}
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
                {t("查看全部任务", "View all tasks")}
              </button>
            ) : undefined
          }
        >
          {filter
            ? t("当前筛选下没有任务。", "No tasks match this filter.")
            : t(
                "还没有任务。故障触发后会自动生成诊断任务。",
                "No tasks yet. A diagnosis task is created automatically when a fault occurs.",
              )}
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
                  {kindLabel(task.signature.kind, locale)} · {task.task_id}
                </span>
                <StatusBadge status={task.status} />
              </div>
              <div className="mt-2 break-words text-base font-semibold text-white">
                {task.card
                  ? localizeDiagnosisCard(
                      task.card,
                      task.signature.kind,
                      task.signature.subject,
                      locale,
                    ).title
                  : locale === "en"
                    ? STATUS_LABEL_EN[task.status]
                    : STATUS_LABEL[task.status]}
              </div>
              <div className="mt-1 break-words text-sm text-slate-400">
                {task.card
                  ? localizeDiagnosisCard(
                      task.card,
                      task.signature.kind,
                      task.signature.subject,
                      locale,
                    ).reason
                  : task.signature.detail}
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
                  {t("更新于", "Updated")}{" "}
                  {formatTime(task.updated_ts, locale)}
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
  const { locale, t } = useI18n();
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
        title={t("任务详情", "Task details")}
        description={
          <span className="break-all font-mono text-xs text-slate-400">{id}</span>
        }
        action={
          <TextLink to="/tasks" muted>
            {t("← 返回任务中心", "← Back to tasks")}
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
                {t("创建", "Created")} {formatTime(data.created_ts, locale)} ·{" "}
                {t("更新", "Updated")} {formatTime(data.updated_ts, locale)}
              </span>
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
              <Card>
                <p className="text-sm text-slate-400">
                  {t(
                    "该任务还没有诊断卡片。",
                    "This task does not have a diagnosis card yet.",
                  )}
                </p>
              </Card>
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
                      ? t("正在确认…", "Approving…")
                      : t(
                          "确认修复（在你的机器上执行）",
                          "Approve repair (runs on your machine)",
                        )}
                  </button>
                  <button
                    type="button"
                    disabled={action.pending !== null}
                    onClick={() => void action.act("reject")}
                    className="min-h-12 rounded-lg border border-line px-4 py-2 text-sm font-medium text-slate-200 transition hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 focus-visible:ring-offset-2 focus-visible:ring-offset-ink disabled:cursor-not-allowed disabled:border-slate-700 disabled:text-slate-500"
                  >
                    {action.pending === "reject"
                      ? t("正在取消…", "Cancelling…")
                      : t("暂不处理", "Not now")}
                  </button>
                </div>
                <p className="mt-2 text-xs text-slate-400">
                  {t(
                    "确认后只会在该实例所在机器上执行修复，不影响其他实例。",
                    "After approval, the repair runs only on this instance's machine and does not affect other instances.",
                  )}
                </p>
              </Card>
            ) : null}

            <Card>
              <h3 className="mb-3 text-sm font-semibold text-slate-300">
                {t("审计链", "Audit trail")}
              </h3>
              {data.audits.length === 0 ? (
                <p className="text-sm text-slate-400">
                  {t("暂无审计记录。", "No audit records yet.")}
                </p>
              ) : (
                <div className="space-y-3">
                  {data.audits.map((entry) => (
                    <div
                      key={entry.id}
                      className="min-w-0 border-l-2 border-line pl-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                        <span className="font-mono">
                          {auditKindLabel(entry.kind, locale)}
                        </span>
                        <span className="tabular-nums">
                          {formatTime(entry.ts, locale)}
                        </span>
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
              <div className="text-xs text-slate-400">
                {t("同类病例", "Similar cases")}
              </div>
              <div className="mt-2 text-2xl font-bold tabular-nums text-white">
                {data.coach.sample_size}
              </div>
              <div className="mt-1 text-xs text-slate-400">
                {data.coach.sample_size === 0
                  ? t(
                      "暂无历史病例，使用模板诊断",
                      "No historical cases; using template diagnosis",
                    )
                  : t(
                      "成功率 {rate}",
                      "{rate} success rate",
                      { rate: formatPercent(data.coach.success_rate) },
                    )}
              </div>
            </Card>
            <Card>
              <h3 className="mb-2 text-sm font-semibold text-slate-300">
                {t("本次病例", "Cases for this task")}
              </h3>
              <CaseList cases={data.cases} />
            </Card>
          </div>
        </div>
      ) : null}
    </div>
  );
}
