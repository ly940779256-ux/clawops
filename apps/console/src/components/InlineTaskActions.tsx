import { useI18n } from "../i18n";
import { useTaskAction } from "../useTaskAction";

const FOCUS =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 focus-visible:ring-offset-2 focus-visible:ring-offset-ink";

export function InlineTaskActions({
  taskId,
  refresh,
}: {
  taskId: string;
  refresh: () => void;
}) {
  const { t } = useI18n();
  const action = useTaskAction(taskId, () => refresh(), refresh);

  return (
    <div className="flex min-w-0 flex-col items-stretch gap-2 sm:items-end">
      <div className="flex flex-wrap gap-2 sm:justify-end">
        <button
          type="button"
          disabled={action.pending !== null}
          onClick={() => void action.act("confirm")}
          className={`min-h-11 rounded-lg bg-accent px-3 text-xs font-semibold text-ink transition hover:brightness-110 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400 ${FOCUS}`}
        >
          {action.pending === "confirm"
            ? t("正在确认…", "Approving…")
            : t("确认修复", "Approve repair")}
        </button>
        <button
          type="button"
          disabled={action.pending !== null}
          onClick={() => void action.act("reject")}
          className={`min-h-11 rounded-lg border border-line px-3 text-xs text-slate-300 transition hover:bg-white/5 disabled:cursor-not-allowed disabled:text-slate-500 ${FOCUS}`}
        >
          {action.pending === "reject"
            ? t("正在取消…", "Cancelling…")
            : t("暂不处理", "Not now")}
        </button>
      </div>
      {action.error ? (
        <p role="alert" className="max-w-sm text-xs leading-5 text-red-300">
          {action.error}
        </p>
      ) : null}
    </div>
  );
}
