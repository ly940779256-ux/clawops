import { useState } from "react";
import type { RuleStage } from "@clawops/contract";
import { api, usePolling } from "../api";
import { useI18n } from "../i18n";
import {
  actionLabel,
  formatPercent,
  formatTime,
  kindLabel,
  RULE_STAGE_LABEL,
  RULE_STAGE_LABEL_EN,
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
  const { locale, t } = useI18n();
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
      <PageHeader
        title={t("病例库", "Case library")}
        description={t(
          "每次修复都会沉淀为病例，按故障指纹聚合",
          "Every repair becomes a case, grouped by fault fingerprint",
        )}
      />
      {error ? <ErrorNotice message={error} onRetry={refresh} /> : null}
      {!data && !error ? <LoadingNotice /> : null}
      {data ? (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Card>
              <div className="text-xs text-slate-400">
                {t("病例总量", "Total cases")}
              </div>
              <div className="mt-2 text-3xl font-bold tabular-nums text-white">
                {data.stats.cases_total}
              </div>
            </Card>
            <Card>
              <div className="text-xs text-slate-400">
                {t("整体成功率", "Overall success rate")}
              </div>
              <div className="mt-2 text-3xl font-bold tabular-nums text-emerald-300">
                {formatPercent(data.stats.success_rate)}
              </div>
            </Card>
            <Card className="col-span-2 sm:col-span-1">
              <div className="text-xs text-slate-400">
                {t("规则分布", "Rule distribution")}
              </div>
              <div className="mt-2 flex flex-wrap gap-x-2 text-sm text-slate-300">
                <span>{t("生效", "Active")} {data.stats.rules.active}</span>
                <span>· {t("影子", "Shadow")} {data.stats.rules.shadow}</span>
                <span>· {t("草稿", "Draft")} {data.stats.rules.draft}</span>
                <span>· {t("退役", "Retired")} {data.stats.rules.retired}</span>
              </div>
            </Card>
          </div>

          <div className="mt-5 grid gap-4 xl:grid-cols-3">
            <section className="min-w-0 space-y-3 xl:col-span-2">
              <h2 className="text-sm font-semibold text-slate-300">
                {t("按指纹聚合", "Grouped by fingerprint")}
              </h2>
              {grouped.length === 0 ? (
                <Empty>{t("还没有病例。", "No cases yet.")}</Empty>
              ) : null}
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
                          {t("{total} 例 · 成功 {success}", "{total} cases · {success} succeeded", {
                            total: group.total,
                            success: group.succeeded,
                          })}
                          <span aria-hidden="true" className="text-accent">
                            {expanded
                              ? t("收起 ▴", "Collapse ▴")
                              : t("详情 ▾", "Details ▾")}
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
                        {t("成功率", "Success rate")} {formatPercent(rate)} ·{" "}
                        {t("最近", "Latest")} {formatTime(group.last, locale)}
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
                                {entry.card_title || t("未命名病例", "Untitled case")} ·{" "}
                                {actionLabel(entry.action, locale)}
                              </span>
                              <span
                                className={
                                  entry.outcome === "succeeded"
                                    ? "text-emerald-300"
                                    : "text-red-300"
                                }
                              >
                                {entry.outcome === "succeeded"
                                  ? t("成功", "Succeeded")
                                  : t("失败", "Failed")}{" "}
                                · {entry.engine} · {entry.elapsed_ms}ms
                              </span>
                            </div>
                          ))}
                        {group.total > 8 ? (
                          <p className="text-xs text-slate-400">
                            {t("仅显示最近 8 例。", "Showing the latest 8 cases only.")}
                          </p>
                        ) : null}
                      </div>
                    ) : null}
                  </Card>
                );
              })}
            </section>

            <section className="min-w-0">
              <h2 className="mb-2 text-sm font-semibold text-slate-300">
                {t("规则", "Rules")}
              </h2>
              <div className="space-y-3">
                {data.rules.length === 0 ? (
                  <Card>
                    <p className="text-sm text-slate-400">
                      {t(
                        "样本达到 3 个且成功率 ≥90% 时会自动生成 draft 规则。",
                        "A draft rule is created automatically after 3 samples with at least 90% success.",
                      )}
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
                        {locale === "en"
                          ? RULE_STAGE_LABEL_EN[rule.stage]
                          : RULE_STAGE_LABEL[rule.stage]}
                      </span>
                    </div>
                    <div className="mt-2 break-words text-sm text-slate-200">
                      {kindLabel(rule.kind, locale)} →{" "}
                      {actionLabel(rule.action, locale)}
                    </div>
                    <div className="mt-1 text-xs text-slate-400">
                      {t("样本 {count}", "{count} samples", {
                        count: rule.sample_size,
                      })}{" "}
                      · {t("成功率", "Success rate")}{" "}
                      {formatPercent(rule.success_rate)}
                    </div>
                    <div className="mt-1 break-all font-mono text-[11px] text-slate-400">
                      {rule.fingerprint ??
                        t("按故障类型匹配", "Match by fault type")}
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
