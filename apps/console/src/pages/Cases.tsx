import { useState } from "react";
import {
  ACTION_LABEL,
  KIND_LABEL,
  type RuleStage,
} from "@clawops/contract";
import { api, usePolling } from "../api";
import {
  formatPercent,
  formatTime,
  RULE_STAGE_LABEL,
} from "../lib";
import {
  Card,
  Empty,
  ErrorNotice,
  LoadingNotice,
  PageHeader,
} from "../ui";

const STAGE_TONE: Record<RuleStage, string> = {
  active: "border-emerald-500/40 text-emerald-300",
  shadow: "border-sky-500/40 text-sky-300",
  draft: "border-amber-500/40 text-amber-300",
  retired: "border-slate-500/40 text-slate-400",
};

export function CasesPage() {
  const [selected, setSelected] = useState<string | null>(null);
  const { data, error, refresh } = usePolling(
    async () => {
      const [cases, rules, stats] = await Promise.all([
        api.cases(300),
        api.rules(),
        api.stats(),
      ]);
      return { cases, rules, stats };
    },
    { intervalMs: 8000 },
  );

  const groups = new Map<
    string,
    { fingerprint: string; kind: string; total: number; succeeded: number; last: number }
  >();
  for (const entry of data?.cases ?? []) {
    const key = entry.signature.fingerprint || "unknown";
    const group =
      groups.get(key) ?? {
        fingerprint: key,
        kind: entry.signature.kind,
        total: 0,
        succeeded: 0,
        last: 0,
      };
    group.total += 1;
    if (entry.outcome === "succeeded") group.succeeded += 1;
    group.last = Math.max(group.last, entry.created_ts);
    groups.set(key, group);
  }
  const grouped = [...groups.values()].sort(
    (a, b) => b.total - a.total || b.last - a.last,
  );

  return (
    <div>
      <PageHeader title="病例库" description="每次修复都会沉淀为病例，按故障指纹聚合" />
      {error ? <ErrorNotice message={error} onRetry={refresh} /> : null}
      {!data && !error ? <LoadingNotice /> : null}
      {data ? (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Card>
              <div className="text-xs text-slate-400">病例总量</div>
              <div className="mt-2 text-3xl font-bold tabular-nums text-white">
                {data.stats.cases_total}
              </div>
            </Card>
            <Card>
              <div className="text-xs text-slate-400">整体成功率</div>
              <div className="mt-2 text-3xl font-bold tabular-nums text-emerald-300">
                {formatPercent(data.stats.success_rate)}
              </div>
            </Card>
            <Card className="col-span-2 sm:col-span-1">
              <div className="text-xs text-slate-400">规则分布</div>
              <div className="mt-2 flex flex-wrap gap-x-2 text-sm text-slate-300">
                <span>active {data.stats.rules.active}</span>
                <span>· shadow {data.stats.rules.shadow}</span>
                <span>· draft {data.stats.rules.draft}</span>
                <span>· retired {data.stats.rules.retired}</span>
              </div>
            </Card>
          </div>

          <div className="mt-5 grid gap-4 xl:grid-cols-3">
            <section className="min-w-0 space-y-3 xl:col-span-2">
              <h2 className="text-sm font-semibold text-slate-300">按指纹聚合</h2>
              {grouped.length === 0 ? <Empty>还没有病例。</Empty> : null}
              {grouped.map((group, index) => {
                const rate = group.total ? group.succeeded / group.total : 0;
                const expanded = selected === group.fingerprint;
                return (
                  <Card
                    key={group.fingerprint}
                    className="transition hover:border-accent/50"
                  >
                    <button
                      type="button"
                      aria-expanded={expanded}
                      aria-controls={
                        expanded ? `case-group-${index}` : undefined
                      }
                      onClick={() =>
                        setSelected(expanded ? null : group.fingerprint)
                      }
                      className="block min-h-11 w-full rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 focus-visible:ring-offset-2 focus-visible:ring-offset-ink"
                    >
                      <span className="flex flex-wrap items-center justify-between gap-2">
                        <span className="min-w-0 break-all font-mono text-xs text-sky-300 sm:text-sm">
                          {group.fingerprint}
                        </span>
                        <span className="flex shrink-0 items-center gap-2 text-xs text-slate-400">
                          {group.total} 例 · 成功 {group.succeeded}
                          <span aria-hidden="true" className="text-accent">
                            {expanded ? "收起 ▴" : "详情 ▾"}
                          </span>
                        </span>
                      </span>
                      <span className="mt-2 block h-2 overflow-hidden rounded-full bg-white/5">
                        <span
                          className="block h-full rounded-full bg-emerald-400"
                          style={{ width: `${rate * 100}%` }}
                        />
                      </span>
                      <span className="mt-2 block text-xs text-slate-400">
                        成功率 {formatPercent(rate)} · 最近{" "}
                        {formatTime(group.last)}
                      </span>
                    </button>
                    {expanded ? (
                      <div
                        id={`case-group-${index}`}
                        className="mt-3 space-y-2 border-t border-line/50 pt-3"
                      >
                        {data.cases
                          .filter(
                            (entry) =>
                              (entry.signature.fingerprint || "unknown") ===
                              group.fingerprint,
                          )
                          .slice(0, 8)
                          .map((entry) => (
                            <div
                              key={entry.case_id}
                              className="flex flex-wrap items-center justify-between gap-2 text-xs"
                            >
                              <span className="min-w-0 break-words text-slate-300">
                                {entry.card_title || "未命名病例"} ·{" "}
                                {ACTION_LABEL[entry.action] ?? entry.action}
                              </span>
                              <span
                                className={
                                  entry.outcome === "succeeded"
                                    ? "text-emerald-300"
                                    : "text-red-300"
                                }
                              >
                                {entry.outcome === "succeeded" ? "成功" : "失败"} ·{" "}
                                {entry.engine} · {entry.elapsed_ms}ms
                              </span>
                            </div>
                          ))}
                        {group.total > 8 ? (
                          <p className="text-xs text-slate-400">仅显示最近 8 例。</p>
                        ) : null}
                      </div>
                    ) : null}
                  </Card>
                );
              })}
            </section>

            <section className="min-w-0">
              <h2 className="mb-2 text-sm font-semibold text-slate-300">规则</h2>
              <div className="space-y-3">
                {data.rules.length === 0 ? (
                  <Card>
                    <p className="text-sm text-slate-400">
                      样本达到 3 个且成功率 ≥90% 时会自动生成 draft 规则。
                    </p>
                  </Card>
                ) : null}
                {data.rules.map((rule) => (
                  <Card key={rule.rule_id}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="min-w-0 break-all font-mono text-xs text-slate-400">
                        {rule.rule_id}
                      </span>
                      <span
                        className={`shrink-0 rounded-full border px-2 py-0.5 text-xs ${STAGE_TONE[rule.stage]}`}
                      >
                        {RULE_STAGE_LABEL[rule.stage]}
                      </span>
                    </div>
                    <div className="mt-2 break-words text-sm text-slate-200">
                      {KIND_LABEL[rule.kind]} → {ACTION_LABEL[rule.action]}
                    </div>
                    <div className="mt-1 text-xs text-slate-400">
                      样本 {rule.sample_size} · 成功率{" "}
                      {formatPercent(rule.success_rate)}
                    </div>
                    <div className="mt-1 break-all font-mono text-[11px] text-slate-400">
                      {rule.fingerprint ?? "按故障类型匹配"}
                    </div>
                    {rule.note ? (
                      <div className="mt-1 break-words text-xs text-slate-400">
                        {rule.note}
                      </div>
                    ) : null}
                  </Card>
                ))}
              </div>
            </section>
          </div>
        </>
      ) : null}
    </div>
  );
}
