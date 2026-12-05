import type { RepairVerification, TaskStatus } from "@clawops/contract";
import { useI18n } from "../i18n";
import { taskStatusMessage, type TaskNoticeTone } from "../lib";

const TONE: Record<TaskNoticeTone, string> = {
  info: "border-sky-500/40 bg-sky-500/10 text-sky-100",
  success: "border-emerald-500/40 bg-emerald-500/10 text-emerald-100",
  danger: "border-red-500/40 bg-red-500/10 text-red-100",
  muted: "border-line bg-panel text-slate-300",
};

export function TaskStatusNotice({
  status,
  resultDetail,
  verification,
  showChecks = false,
}: {
  status: TaskStatus;
  resultDetail?: string;
  verification?: RepairVerification;
  showChecks?: boolean;
}) {
  const { locale, t } = useI18n();
  const message = taskStatusMessage(status, verification?.ok, locale);
  if (!message) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className={`rounded-xl border p-4 text-sm ${TONE[message.tone]}`}
    >
      <div className="font-medium">
        {message.tone === "info" ? (
          <span
            aria-hidden="true"
            className="mr-2 inline-block h-2 w-2 animate-pulse rounded-full bg-current align-middle motion-reduce:animate-none"
          />
        ) : null}
        {message.title}
      </div>
      <p className="mt-1 text-xs opacity-90">{message.body}</p>
      {resultDetail ? (
        <p className="mt-2 break-words text-sm opacity-95">{resultDetail}</p>
      ) : null}
      {showChecks && verification && verification.checks.length > 0 ? (
        <ul className="mt-3 space-y-1 border-t border-white/15 pt-2 text-xs">
          {verification.checks.map((check, index) => (
            <li key={`${check.name}-${index}`} className="break-words">
              <span className={check.ok ? "text-emerald-300" : "text-red-300"}>
                {check.ok ? t("通过", "Passed") : t("未通过", "Failed")}
              </span>
              <span className="opacity-80">
                {" "}
                · {check.name}
                {check.detail
                  ? `${t("：", ": ")}${check.detail}`
                  : ""}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
