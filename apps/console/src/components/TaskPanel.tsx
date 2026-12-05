import type {
  CaseRecord,
  DiagnosisCard,
  DiagnosisEvidence,
  FaultKind,
} from "@clawops/contract";
import { useI18n } from "../i18n";
import { actionLabel, localizeDiagnosisCard } from "../lib";
import { Card, EvidenceLine, RiskBadge } from "../ui";

export function TaskPanel({
  card,
  kind,
  subject,
  evidence,
  engine,
}: {
  card: DiagnosisCard;
  kind: FaultKind;
  subject: string;
  evidence?: DiagnosisEvidence;
  engine?: string;
}) {
  const { locale, t } = useI18n();
  const displayCard = localizeDiagnosisCard(card, kind, subject, locale);
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h2 className="min-w-0 break-words text-lg font-semibold text-white">
          {displayCard.title}
        </h2>
        <RiskBadge risk={displayCard.risk} />
      </div>
      <dl className="mt-4 grid gap-3 text-sm md:grid-cols-2">
        <div className="min-w-0">
          <dt className="text-xs text-slate-400">{t("原因", "Cause")}</dt>
          <dd className="mt-1 break-words text-slate-200">
            {displayCard.reason}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs text-slate-400">{t("影响", "Impact")}</dt>
          <dd className="mt-1 break-words text-slate-200">
            {displayCard.impact}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs text-slate-400">
            {t("建议", "Recommendation")}
          </dt>
          <dd className="mt-1 break-words text-slate-200">
            {displayCard.suggestion}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs text-slate-400">
            {displayCard.action === "notify_only"
              ? t("处置方式", "Handling")
              : t("修复动作", "Repair action")}
          </dt>
          <dd className="mt-1 break-words font-medium text-accent">
            {actionLabel(displayCard.action, locale)}
          </dd>
        </div>
      </dl>
      <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-line/60 pt-3">
        <EvidenceLine
          sampleSize={evidence?.sample_size ?? 0}
          successRate={evidence?.success_rate ?? null}
          confidence={evidence?.confidence ?? "low"}
        />
        <span className="text-xs text-slate-400">
          {t("诊断引擎：", "Diagnosis engine: ")}
          {engine ?? "template"}
        </span>
      </div>
    </Card>
  );
}

export function CaseList({ cases }: { cases: CaseRecord[] }) {
  const { locale, t } = useI18n();
  if (cases.length === 0) {
    return (
      <p className="text-sm text-slate-400">
        {t("该任务还没有关联病例。", "This task has no linked cases yet.")}
      </p>
    );
  }
  return (
    <div className="space-y-2">
      {cases.map((entry) => (
        <div
          key={entry.case_id}
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line/60 px-3 py-2 text-sm"
        >
          <span className="min-w-0 break-words text-slate-200">
            {entry.card_title || t("未命名病例", "Untitled case")}
          </span>
          <span className="text-xs text-slate-400">
            <span
              className={
                entry.outcome === "succeeded" ? "text-emerald-300" : "text-red-300"
              }
            >
              {entry.outcome === "succeeded"
                ? t("成功", "Succeeded")
                : t("失败", "Failed")}
            </span>
            {" · "}
            {actionLabel(entry.action, locale)} · {entry.engine} ·{" "}
            {entry.elapsed_ms}ms
          </span>
        </div>
      ))}
    </div>
  );
}
