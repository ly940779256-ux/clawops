import { api, usePolling } from "../api";
import { useI18n } from "../i18n";
import {
  auditKindLabel,
  countOnlineInstances,
  formatPercent,
  formatTime,
} from "../lib";
import {
  Card,
  ErrorNotice,
  LoadingNotice,
  PageHeader,
  StatusBadge,
  TextLink,
} from "../ui";

export function OverviewPage() {
  const { locale, t } = useI18n();
  const { data, error, refresh } = usePolling(async () => {
    const [instances, stats, audits] = await Promise.all([
      api.instances(),
      api.stats(),
      api.audit(12),
    ]);
    return { instances, stats, audits };
  });

  return (
    <div>
      <PageHeader
        title={t("总览", "Overview")}
        description={t(
          "实例状态、边车健康与最近的运维动作",
          "Instance status, sidecar health, and recent operations",
        )}
      />
      {error ? <ErrorNotice message={error} onRetry={refresh} /> : null}
      {!data && !error ? <LoadingNotice /> : null}

      {data ? (
        <>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <Card>
              <div className="text-xs text-slate-400">
                {t("活跃实例", "Active instances")}
              </div>
              <div className="mt-2 text-3xl font-bold tabular-nums text-white">
                {countOnlineInstances(data.instances)}
                <span className="ml-1 text-base font-normal text-slate-400">
                  / {data.instances.length}
                </span>
              </div>
            </Card>
            <Card>
              <div className="text-xs text-slate-400">
                {t("病例总数", "Total cases")}
              </div>
              <div className="mt-2 text-3xl font-bold tabular-nums text-white">
                {data.stats.cases_total}
              </div>
            </Card>
            <Card>
              <div className="text-xs text-slate-400">
                {t("历史成功率", "Historical success rate")}
              </div>
              <div className="mt-2 text-3xl font-bold tabular-nums text-emerald-300">
                {formatPercent(data.stats.success_rate)}
              </div>
            </Card>
            <Card>
              <div className="text-xs text-slate-400">
                {t("生效规则", "Active rules")}
              </div>
              <div className="mt-2 text-3xl font-bold tabular-nums text-accent">
                {data.stats.rules.active}
              </div>
            </Card>
          </div>

          <div className="mt-5 grid gap-4 xl:grid-cols-5">
            <section className="min-w-0 xl:col-span-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-300">
                  {t("实例", "Instances")}
                </h2>
                <TextLink to="/instances" muted>
                  {t("管理实例", "Manage instances")}
                </TextLink>
              </div>
              <div className="space-y-3">
                {data.instances.length === 0 ? (
                  <Card>
                    <p className="text-sm text-slate-400">
                      {t(
                        "还没有实例接入。启动客户端插件后会自动出现。",
                        "No instances connected yet. They appear automatically after the client plugin starts.",
                      )}
                    </p>
                  </Card>
                ) : null}
                {data.instances.map((instance) => (
                  <Card key={instance.instance_id}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span className="min-w-0 break-all font-mono text-sm text-white">
                          {instance.instance_id}
                        </span>
                        <StatusBadge status={instance.status} />
                      </div>
                      <span className="text-xs tabular-nums text-slate-400">
                        {t("心跳", "Heartbeat")}{" "}
                        {formatTime(instance.last_heartbeat_ts, locale)}
                      </span>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-400">
                      <span className="break-words">
                        {t("渠道：", "Channels: ")}
                        {instance.channels.length
                          ? instance.channels
                              .map(
                                (channel) =>
                                  `${channel.name} ${channel.ok ? t("正常", "OK") : t("异常", "Error")}`,
                              )
                              .join(t("、", ", "))
                          : t("未上报", "Not reported")}
                      </span>
                      <span>
                        {t("边车：", "Sidecar: ")}
                        {instance.sidecar
                          ? `v${instance.sidecar.version}`
                          : t("未上报", "Not reported")}
                      </span>
                      <span>
                        {t("Gateway：", "Gateway: ")}
                        {instance.sidecar
                          ? instance.sidecar.gateway_ok
                            ? t("健康", "Healthy")
                            : t("异常", "Error")
                          : t("未上报", "Not reported")}
                      </span>
                      <span>
                        {t("待处理任务：", "Pending tasks: ")}
                        {instance.pending_tasks}
                      </span>
                    </div>
                  </Card>
                ))}
              </div>
            </section>

            <section className="min-w-0 xl:col-span-2">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-300">
                  {t("最近动作", "Recent activity")}
                </h2>
                <TextLink to="/audit" muted>
                  {t("查看全部", "View all")}
                </TextLink>
              </div>
              <Card className="space-y-3">
                {data.audits.length === 0 ? (
                  <p className="text-sm text-slate-400">
                    {t("暂无审计记录。", "No audit records yet.")}
                  </p>
                ) : null}
                {data.audits.map((entry) => (
                  <div
                    key={entry.id}
                    className="min-w-0 border-b border-line/40 pb-2 last:border-0 last:pb-0"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
                      <span className="min-w-0 break-all">
                        {auditKindLabel(entry.kind, locale)}
                      </span>
                      <span className="shrink-0 tabular-nums">
                        {formatTime(entry.ts, locale)}
                      </span>
                    </div>
                    <div className="mt-1 break-words text-sm text-slate-200">
                      {entry.summary}
                    </div>
                  </div>
                ))}
              </Card>
            </section>
          </div>
        </>
      ) : null}
    </div>
  );
}
