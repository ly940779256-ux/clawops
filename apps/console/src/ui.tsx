import type { ReactNode } from "react";
import { Link, NavLink, Outlet, useNavigate } from "react-router-dom";
import type { DiagnosisRisk } from "@clawops/contract";
import { api, usePolling } from "./api";
import { useAuth } from "./auth";
import { LanguageToggle, useI18n } from "./i18n";
import { STATUS_LABEL, STATUS_LABEL_EN, formatPercent } from "./lib";

const NAV = [
  { to: "/", zh: "总览", en: "Overview", end: true },
  { to: "/tasks", zh: "任务", en: "Tasks" },
  { to: "/audit", zh: "审计", en: "Audit" },
  { to: "/cases", zh: "病例", en: "Cases" },
  { to: "/instances", zh: "实例", en: "Instances" },
  { to: "/onboard", zh: "接入", en: "Onboard" },
];

const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 focus-visible:ring-offset-2 focus-visible:ring-offset-ink";

export function Layout() {
  const { user, logout } = useAuth();
  const { locale, t } = useI18n();
  const navigate = useNavigate();
  const { data: health, error: healthError } = usePolling(() => api.stats(), {
    intervalMs: 30000,
  });
  const healthState = healthError ? "offline" : health ? "online" : "connecting";
  const healthStyles = {
    online: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
    offline: "border-red-500/40 bg-red-500/10 text-red-200",
    connecting: "border-line bg-white/5 text-slate-400",
  }[healthState];
  const healthLabel = {
    online: t("云端在线", "Cloud online"),
    offline: t("云端离线", "Cloud offline"),
    connecting: t("连接中…", "Connecting…"),
  }[healthState];

  return (
    <div className="min-h-dvh bg-ink text-slate-100">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-panel focus:px-4 focus:py-3 focus:text-sm focus:text-white"
      >
        {t("跳到主要内容", "Skip to main content")}
      </a>

      <div className="mx-auto flex min-h-dvh max-w-[1500px]">
        <aside className="hidden w-48 shrink-0 border-r border-line/70 bg-panel/70 px-4 py-6 md:block">
          <div className="mb-8 px-2">
            <div className="text-xl font-bold tracking-wide text-white">ClawOps</div>
            <div className="mt-1 text-xs text-slate-400">
              {t("云端运维控制台", "Cloud operations console")}
            </div>
          </div>
          <nav aria-label={t("主导航", "Main navigation")} className="space-y-1">
            {NAV.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `flex min-h-11 items-center rounded-lg px-3 text-sm transition ${FOCUS_RING} ${
                    isActive
                      ? "bg-accent/15 text-accent"
                      : "text-slate-300 hover:bg-white/5 hover:text-white"
                  }`
                }
              >
                {locale === "en" ? item.en : item.zh}
              </NavLink>
            ))}
          </nav>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex items-center justify-between gap-3 border-b border-line/70 bg-panel/60 px-4 py-4 md:px-8">
            <div className="min-w-0">
              <div className="text-lg font-semibold text-white md:text-xl">ClawOps</div>
              <div className="mt-0.5 text-xs leading-5 text-slate-400">
                {t(
                  "本地部署 · 边车守护 · 病例自进化",
                  "Local-first · Guardian sidecar · Case learning",
                )}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span className="hidden max-w-32 truncate text-xs text-slate-300 sm:inline">
                {user?.username}
              </span>
              <LanguageToggle />
              <button
                type="button"
                onClick={() => {
                  void logout().finally(() =>
                    navigate("/login", { replace: true }),
                  );
                }}
                className={`min-h-9 rounded-lg border border-line px-3 text-xs text-slate-300 transition hover:bg-white/5 ${FOCUS_RING}`}
              >
                {t("退出", "Sign out")}
              </button>
              <div
                role="status"
                aria-live="polite"
                title={t("云端 API 连通状态", "Cloud API connectivity")}
                className={`shrink-0 rounded-full border px-3 py-1 text-xs ${healthStyles}`}
              >
                {healthLabel}
              </div>
            </div>
          </header>

          <main id="main" tabIndex={-1} className="flex-1 px-4 py-5 pb-28 md:px-8 md:py-7 md:pb-8">
            <Outlet />
          </main>
        </div>
      </div>

      <nav
        aria-label={t("主导航", "Main navigation")}
        className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-panel/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
      >
        <div className="grid grid-cols-6">
          {NAV.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `flex min-h-12 flex-col items-center justify-center gap-1 border-t-2 px-1 text-xs transition ${FOCUS_RING} ${
                  isActive
                    ? "border-accent text-accent"
                    : "border-transparent text-slate-400 hover:text-slate-200"
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <span
                    aria-hidden="true"
                    className={`h-1 w-1 rounded-full ${
                      isActive ? "bg-accent" : "bg-transparent"
                    }`}
                  />
                  <span>{locale === "en" ? item.en : item.zh}</span>
                </>
              )}
            </NavLink>
          ))}
        </div>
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
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-xl font-bold text-white md:text-2xl">{title}</h1>
        {description ? (
          <div className="mt-1 break-words text-sm text-slate-400">
            {description}
          </div>
        ) : null}
      </div>
      {action}
    </div>
  );
}

export function TextLink({
  to,
  children,
  muted = false,
  className = "",
}: {
  to: string;
  children: ReactNode;
  muted?: boolean;
  className?: string;
}) {
  return (
    <Link
      to={to}
      className={`inline-flex min-h-11 items-center gap-1 text-sm underline-offset-4 transition ${FOCUS_RING} ${
        muted
          ? "text-slate-400 hover:text-slate-200 hover:underline"
          : "text-accent hover:underline"
      } ${className}`}
    >
      {children}
    </Link>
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
      className={`min-w-0 rounded-xl border border-line/70 bg-panel/70 p-4 shadow-lg shadow-black/10 ${className}`}
    >
      {children}
    </div>
  );
}

export function Empty({
  children,
  action,
}: {
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="rounded-xl border border-dashed border-line/70 px-4 py-12 text-center text-sm text-slate-400">
      {children}
      {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </div>
  );
}

export function LoadingNotice({ label }: { label?: string }) {
  const { t } = useI18n();
  return (
    <div role="status" className="flex items-center gap-2 text-sm text-slate-400">
      <span
        aria-hidden="true"
        className="h-2 w-2 animate-pulse rounded-full bg-accent motion-reduce:animate-none"
      />
      {label ?? t("加载中…", "Loading…")}
    </div>
  );
}

export function ErrorNotice({
  message,
  onRetry,
  retryLabel,
  onDismiss,
}: {
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
  onDismiss?: () => void;
}) {
  const { t } = useI18n();
  return (
    <div
      role="alert"
      className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-200"
    >
      <span className="min-w-0 break-words">
        {t("请求失败：", "Request failed: ")}
        {message}
      </span>
      {onRetry || onDismiss ? (
        <span className="flex shrink-0 items-center gap-1">
          {onRetry ? (
            <button
              type="button"
              onClick={onRetry}
              className={`min-h-11 rounded border border-red-400/40 px-3 text-xs hover:bg-red-500/10 ${FOCUS_RING}`}
            >
              {retryLabel ?? t("重试", "Retry")}
            </button>
          ) : null}
          {onDismiss ? (
            <button
              type="button"
              onClick={onDismiss}
              aria-label={t("关闭错误提示", "Dismiss error")}
              className={`min-h-11 rounded px-3 text-xs text-red-200/80 hover:bg-red-500/10 ${FOCUS_RING}`}
            >
              {t("关闭", "Close")}
            </button>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}

const BADGE_LABEL: Record<string, string> = {
  ...STATUS_LABEL,
  online: "在线",
  warn: "告警",
  critical: "严重",
  offline: "离线",
  unknown: "未知",
};

const BADGE_LABEL_EN: Record<string, string> = {
  ...STATUS_LABEL_EN,
  online: "Online",
  warn: "Warning",
  critical: "Critical",
  offline: "Offline",
  unknown: "Unknown",
};

export function StatusBadge({ status }: { status: string }) {
  const { locale } = useI18n();
  const styles: Record<string, string> = {
    online: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
    succeeded: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
    warn: "border-amber-500/40 bg-amber-500/10 text-amber-300",
    pending_confirm: "border-amber-500/40 bg-amber-500/10 text-amber-300",
    diagnosing: "border-sky-500/40 bg-sky-500/10 text-sky-300",
    executing: "border-sky-500/40 bg-sky-500/10 text-sky-300",
    notified: "border-amber-500/40 bg-amber-500/10 text-amber-300",
    recovered: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
    confirmed: "border-sky-500/40 bg-sky-500/10 text-sky-300",
    detected: "border-slate-500/40 bg-slate-500/10 text-slate-300",
    critical: "border-red-500/40 bg-red-500/10 text-red-300",
    failed: "border-red-500/40 bg-red-500/10 text-red-300",
    cancelled: "border-slate-500/40 bg-slate-500/10 text-slate-400",
    offline: "border-slate-600 bg-slate-800 text-slate-400",
    unknown: "border-slate-600 bg-slate-800 text-slate-400",
  };
  return (
    <span
      className={`inline-flex shrink-0 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs ${
        styles[status] ?? styles.detected
      }`}
    >
      {locale === "en"
        ? (BADGE_LABEL_EN[status] ?? status)
        : (BADGE_LABEL[status] ?? status)}
    </span>
  );
}

export function RiskBadge({ risk }: { risk: DiagnosisRisk }) {
  const { t } = useI18n();
  const styles: Record<DiagnosisRisk, string> = {
    low: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
    medium: "border-amber-500/40 bg-amber-500/10 text-amber-300",
    high: "border-red-500/40 bg-red-500/10 text-red-300",
  };
  return (
    <span
      className={`shrink-0 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs ${styles[risk]}`}
    >
      {t("风险：", "Risk: ")}
      {risk === "low" ? t("低", "Low") : risk === "medium" ? t("中", "Medium") : t("高", "High")}
    </span>
  );
}

const CONFIDENCE_LABEL: Record<string, string> = {
  high: "高",
  medium: "中",
  low: "低",
};

const CONFIDENCE_LABEL_EN: Record<string, string> = {
  high: "high",
  medium: "medium",
  low: "low",
};

export function EvidenceLine({
  sampleSize,
  successRate,
  confidence,
}: {
  sampleSize: number;
  successRate: number | null;
  confidence: string;
}) {
  const { locale, t } = useI18n();
  if (sampleSize === 0) {
    return (
      <span className="text-xs text-slate-400">
        {t(
          "暂无历史病例，使用模板诊断",
          "No historical cases; using template diagnosis",
        )}
      </span>
    );
  }
  return (
    <span className="text-xs text-sky-300">
      {locale === "en"
        ? `${sampleSize} similar case${sampleSize === 1 ? "" : "s"}, ${formatPercent(successRate)} success · ${CONFIDENCE_LABEL_EN[confidence] ?? confidence} confidence`
        : `${sampleSize} 个类似病例，成功率 ${formatPercent(successRate)} · 置信度 ${
            CONFIDENCE_LABEL[confidence] ?? confidence
          }`}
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
      className={`min-h-11 rounded-lg px-4 py-2 text-sm font-medium transition disabled:cursor-not-allowed ${FOCUS_RING} ${styles}`}
    >
      {children}
    </button>
  );
}
