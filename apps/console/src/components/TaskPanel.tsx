import {
  ACTION_LABEL,
  type CaseRecord,
  type DiagnosisCard,
  type DiagnosisEvidence,
} from "@clawops/contract";
import { Card, EvidenceLine, RiskBadge } from "../ui";

export function TaskPanel({
  card,
  evidence,
  engine,
}: {
  card: DiagnosisCard;
  evidence?: DiagnosisEvidence;
  engine?: string;
}) {
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h2 className="text-lg font-semibold text-white">{card.title}</h2>
        <RiskBadge risk={card.risk} />
      </div>
      <dl className="mt-4 grid gap-3 text-sm md:grid-cols-2">
        <div>
          <dt className="text-xs text-slate-500">原因</dt>
          <dd className="mt-1 text-slate-200">{card.reason}</dd>
        </div>
        <div>
          <dt className="text-xs text-slate-500">影响</dt>
          <dd className="mt-1 text-slate-200">{card.impact}</dd>
        </div>
        <div>
          <dt className="text-xs text-slate-500">建议</dt>
          <dd className="mt-1 text-slate-200">{card.suggestion}</dd>
        </div>
        <div>
          <dt className="text-xs text-slate-500">修复动作</dt>
          <dd className="mt-1 font-medium text-accent">
            {ACTION_LABEL[card.action]}
          </dd>
        </div>
      </dl>
      <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-line/60 pt-3">
        <EvidenceLine
          sampleSize={evidence?.sample_size ?? 0}
          successRate={evidence?.success_rate ?? null}
          confidence={evidence?.confidence ?? "low"}
        />
        <span className="text-xs text-slate-500">诊断引擎：{engine ?? "template"}</span>
      </div>
    </Card>
  );
}

export function CaseList({ cases }: { cases: CaseRecord[] }) {
  if (cases.length === 0) {
    return <p className="text-sm text-slate-400">该任务还没有关联病例。</p>;
  }
  return (
    <div className="space-y-2">
      {cases.map((entry) => (
        <div
          key={entry.case_id}
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line/60 px-3 py-2 text-sm"
        >
          <span className="text-slate-200">{entry.card_title}</span>
          <span className="text-xs text-slate-400">
            {entry.outcome === "succeeded" ? "成功" : "失败"} · {entry.action} ·{" "}
            {entry.engine}
          </span>
        </div>
      ))}
    </div>
  );
}
