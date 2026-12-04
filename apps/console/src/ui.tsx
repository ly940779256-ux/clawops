import type { ReactNode } from "react";
import { NavLink, Outlet } from "react-router-dom";
import type { DiagnosisRisk, TaskStatus } from "@clawops/contract";

const NAV = [
  { to: "/", label: "总览", end: true },
  { to: "/tasks", label: "任务" },
  { to: "/audit", label: "审计" },
  { to: "/cases", label: "病例" },
  { to: "/instances", label: "实例" },
];

export function Layout() {
  return (
    <div className="min-h-screen bg-ink text-slate-100">
      <div className="mx-auto flex min-h-screen max-w-[1500px]">
        <aside className="hidden w-48 shrink-0 border-r border-line/70 bg-panel/70 px-4 py-6 md:block">
          <div className="mb-8 px-2">
            <div className="text-xl font-bold tracking-wide text-white">ClawOps</div>
            <div className="mt-1 text-xs text-slate-400">云端运维控制台</div>
          </div>
          <nav className="space-y-1">
            {NAV.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `block rounded-lg px-3 py-2 text-sm transition ${
                    isActive
                      ? "bg-accent/15 text-accent"
                      : "text-slate-300 hover:bg-white/5 hover:text-white"
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex items-center justify-between border-b border-line/70 bg-panel/60 px-4 py-4 md:px-8">
            <div>
              <div className="text-lg font-semibold text-white md:text-xl">ClawOps</div>
              <div className="text-xs text-slate-400">本地部署 · 边车守护 · 病例自进化</div>
            </div>
            <div className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs text-emerald-300">
              云端在线
            </div>
          </header>

          <main className="flex-1 px-4 py-5 pb-24 md:px-8 md:py-7 md:pb-8">
            <Outlet />
          </main>
        </div>
      </div>

      <nav className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-5 border-t border-line bg-panel/95 backdrop-blur md:hidden">
        {NAV.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              `py-3 text-center text-xs ${
                isActive ? "text-accent" : "text-slate-400"
              }`
            }
          >
            {item.label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

export function PageHeader({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-bold text-white md:text-2xl">{title}</h1>
        {description ? (
          <p className="mt-1 text-sm text-slate-400">{description}</p>
        ) : null}
      </div>
      {action}
    </div>
  );
}

export function Card({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`rounded-xl border border-line/70 bg-panel/70 p-4 shadow-lg shadow-black/10 ${className}`}
    >
      {children}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-line/70 px-4 py-12 text-center text-sm text-slate-400">
      {children}
    </div>
  );
}

export function ErrorNotice({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-200">
      <span>请求失败：{message}</span>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="rounded border border-red-400/40 px-2 py-1 text-xs"
        >
          重试
        </button>
      ) : null}
    </div>
  );
}

export function StatusBadge({ status }: { status: TaskStatus | string }) {
  const styles: Record<string, string> = {
    online: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
    succeeded: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
    warn: "border-amber-500/40 bg-amber-500/10 text-amber-300",
    pending_confirm: "border-amber-500/40 bg-amber-500/10 text-amber-300",
    diagnosing: "border-sky-500/40 bg-sky-500/10 text-sky-300",
    executing: "border-sky-500/40 bg-sky-500/10 text-sky-300",
    confirmed: "border-sky-500/40 bg-sky-500/10 text-sky-300",
    detected: "border-slate-500/40 bg-slate-500/10 text-slate-300",
    critical: "border-red-500/40 bg-red-500/10 text-red-300",
    failed: "border-red-500/40 bg-red-500/10 text-red-300",
    cancelled: "border-slate-500/40 bg-slate-500/10 text-slate-400",
    offline: "border-slate-600 bg-slate-800 text-slate-400",
  };
  const labels: Record<string, string> = {
    online: "在线",
    warn: "告警",
    critical: "严重",
    offline: "离线",
    succeeded: "已修复",
    failed: "失败",
    cancelled: "已取消",
    pending_confirm: "待确认",
    diagnosing: "诊断中",
    executing: "执行中",
    confirmed: "已确认",
    detected: "已检测",
  };
  return (
    <span
      className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs ${
        styles[status] ?? styles.detected
      }`}
    >
      {labels[status] ?? status}
    </span>
  );
}

export function RiskBadge({ risk }: { risk: DiagnosisRisk }) {
  const styles: Record<DiagnosisRisk, string> = {
    low: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
    medium: "border-amber-500/40 bg-amber-500/10 text-amber-300",
    high: "border-red-500/40 bg-red-500/10 text-red-300",
  };
  return (
    <span className={`rounded-full border px-2.5 py-0.5 text-xs ${styles[risk]}`}>
      风险：{risk === "low" ? "低" : risk === "medium" ? "中" : "高"}
    </span>
  );
}

export function EvidenceLine({
  sampleSize,
  successRate,
  confidence,
}: {
  sampleSize: number;
  successRate: number | null;
  confidence: string;
}) {
  if (sampleSize === 0) {
    return <span className="text-xs text-slate-400">暂无历史病例，使用模板诊断</span>;
  }
  const rate = successRate === null ? "—" : `${(successRate * 100).toFixed(1)}%`;
  return (
    <span className="text-xs text-sky-300">
      {sampleSize} 个类似病例，成功率 {rate} · 置信度 {confidence}
    </span>
  );
}

export function ProgressButton({
  children,
  onClick,
  disabled,
  tone = "primary",
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  tone?: "primary" | "ghost" | "danger";
}) {
  const styles = {
    primary:
      "bg-accent text-ink hover:brightness-110 disabled:bg-slate-700 disabled:text-slate-400",
    ghost:
      "border border-line text-slate-200 hover:bg-white/5 disabled:text-slate-500",
    danger:
      "border border-red-500/50 text-red-200 hover:bg-red-500/10 disabled:text-slate-500",
  }[tone];
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`min-h-11 rounded-lg px-4 py-2 text-sm font-medium transition ${styles}`}
    >
      {children}
    </button>
  );
}
