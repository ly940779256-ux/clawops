import { useState } from "react";
import { api, formatTime, usePolling } from "../api";
import { Card, Empty, ErrorNotice, PageHeader } from "../ui";

export function CasesPage() {
  const [selected, setSelected] = useState<string | null>(null);
  const { data, error, loading, refresh } = usePolling(async () => {
    const [cases, rules, stats] = await Promise.all([
      api.cases(300),
      api.rules(),
      api.stats(),
    ]);
    return { cases, rules, stats };
  }, 8000);

  const groups = new Map<
    string,
    { fingerprint: string; kind: string; total: number; succeeded: number; last: number }
  >();
  for (const entry of data?.cases ?? []) {
    const key = entry.signature.fingerprint;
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
  const grouped = [...groups.values()].sort((a, b) => b.total - a.total);

  return (
    <div>
      <PageHeader title="病例库" description="每次修复都会沉淀为病例，按故障指纹聚合" />
      {error ? <ErrorNotice message={error} onRetry={refresh} /> : null}
      {loading && !data ? <p className="text-sm text-slate-400">加载中…</p> : null}
      {data ? (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Card>
              <div className="text-xs text-slate-400">病例总量</div>
              <div className="mt-2 text-3xl font-bold text-white">
                {data.stats.cases_total}
              </div>
            </Card>
            <Card>
              <div className="text-xs text-slate-400">整体成功率</div>
              <div className="mt-2 text-3xl font-bold text-emerald-300">
                {data.stats.success_rate === null
                  ? "—"
                  : `${(data.stats.success_rate * 100).toFixed(1)}%`}
              </div>
            </Card>
            <Card>
              <div className="text-xs text-slate-400">规则分布</div>
              <div className="mt-2 text-sm text-slate-300">
                active {data.stats.rules.active} · draft {data.stats.rules.draft} ·
                retired {data.stats.rules.retired}
              </div>
            </Card>
          </div>

          <div className="mt-5 grid gap-4 xl:grid-cols-3">
            <section className="space-y-3 xl:col-span-2">
              <h2 className="text-sm font-semibold text-slate-300">按指纹聚合</h2>
              {grouped.length === 0 ? <Empty>还没有病例。</Empty> : null}
              {grouped.map((group) => {
                const rate = group.total ? group.succeeded / group.total : 0;
                return (
                  <button
                    key={group.fingerprint}
                    type="button"
                    onClick={() =>
                      setSelected(
                        selected === group.fingerprint ? null : group.fingerprint,
                      )
                    }
                    className="w-full text-left"
                  >
                    <Card className="transition hover:border-accent/50">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-sm text-sky-300">
                          {group.fingerprint}
                        </span>
                        <span className="text-xs text-slate-400">
                          {group.total} 例 · 成功 {group.succeeded}
                        </span>
                      </div>
                      <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/5">
                        <div
                          className="h-full rounded-full bg-emerald-400"
                          style={{ width: `${rate * 100}%` }}
                        />
                      </div>
                      <div className="mt-2 text-xs text-slate-500">
                        成功率 {(rate * 100).toFixed(1)}% · 最近{" "}
                        {formatTime(group.last)}
                      </div>
                      {selected === group.fingerprint ? (
                        <div className="mt-3 space-y-2 border-t border-line/50 pt-3">
                          {data.cases
                            .filter(
                              (entry) =>
                                entry.signature.fingerprint === group.fingerprint,
                            )
                            .slice(0, 8)
                            .map((entry) => (
                              <div
                                key={entry.case_id}
                                className="flex flex-wrap items-center justify-between gap-2 text-xs"
                              >
                                <span className="text-slate-300">
                                  {entry.card_title} · {entry.action}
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
                        </div>
                      ) : null}
                    </Card>
                  </button>
                );
              })}
            </section>

            <section>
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
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs text-slate-400">
                        {rule.rule_id}
                      </span>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-xs ${
                          rule.stage === "active"
                            ? "border-emerald-500/40 text-emerald-300"
                            : "border-amber-500/40 text-amber-300"
                        }`}
                      >
                        {rule.stage}
                      </span>
                    </div>
                    <div className="mt-2 text-sm text-slate-200">
                      {rule.kind} → {rule.action}
                    </div>
                    <div className="mt-1 text-xs text-slate-500">
                      样本 {rule.sample_size} · 成功率{" "}
                      {rule.success_rate === null
                        ? "—"
                        : `${(rule.success_rate * 100).toFixed(1)}%`}
                    </div>
                    <div className="mt-1 text-xs text-slate-500">{rule.note}</div>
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
