import { api, usePolling } from "../api";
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
      <PageHeader title="总览" description="实例状态、边车健康与最近的运维动作" />
      {error ? <ErrorNotice message={error} onRetry={refresh} /> : null}
      {!data && !error ? <LoadingNotice /> : null}

      {data ? (
        <>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <Card>
              <div className="text-xs text-slate-400">活跃实例</div>
              <div className="mt-2 text-3xl font-bold tabular-nums text-white">
                {countOnlineInstances(data.instances)}
                <span className="ml-1 text-base font-normal text-slate-400">
                  / {data.instances.length}
                </span>
              </div>
            </Card>
            <Card>
              <div className="text-xs text-slate-400">病例总数</div>
              <div className="mt-2 text-3xl font-bold tabular-nums text-white">
                {data.stats.cases_total}
              </div>
            </Card>
            <Card>
              <div className="text-xs text-slate-400">历史成功率</div>
              <div className="mt-2 text-3xl font-bold tabular-nums text-emerald-300">
                {formatPercent(data.stats.success_rate)}
              </div>
            </Card>
            <Card>
              <div className="text-xs text-slate-400">生效规则</div>
              <div className="mt-2 text-3xl font-bold tabular-nums text-accent">
                {data.stats.rules.active}
              </div>
            </Card>
          </div>

          <div className="mt-5 grid gap-4 xl:grid-cols-5">
            <section className="min-w-0 xl:col-span-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-300">实例</h2>
                <TextLink to="/instances" muted>
                  管理实例
                </TextLink>
              </div>
              <div className="space-y-3">
                {data.instances.length === 0 ? (
                  <Card>
                    <p className="text-sm text-slate-400">
                      还没有实例接入。启动客户端插件后会自动出现。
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
                        心跳 {formatTime(instance.last_heartbeat_ts)}
                      </span>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-400">
                      <span className="break-words">
                        渠道：
                        {instance.channels.length
                          ? instance.channels
                              .map(
                                (channel) =>
                                  `${channel.name}${channel.ok ? "正常" : "异常"}`,
                              )
                              .join("、")
                          : "未上报"}
                      </span>
                      <span>
                        边车：
                        {instance.sidecar
                          ? `v${instance.sidecar.version}`
                          : "未上报"}
                      </span>
                      <span>
                        Gateway：
                        {instance.sidecar
                          ? instance.sidecar.gateway_ok
                            ? "健康"
                            : "异常"
                          : "未上报"}
                      </span>
                      <span>待处理任务：{instance.pending_tasks}</span>
                    </div>
                  </Card>
                ))}
              </div>
            </section>

            <section className="min-w-0 xl:col-span-2">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-300">最近动作</h2>
                <TextLink to="/audit" muted>
                  查看全部
                </TextLink>
              </div>
              <Card className="space-y-3">
                {data.audits.length === 0 ? (
                  <p className="text-sm text-slate-400">暂无审计记录。</p>
                ) : null}
                {data.audits.map((entry) => (
                  <div
                    key={entry.id}
                    className="min-w-0 border-b border-line/40 pb-2 last:border-0 last:pb-0"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
                      <span className="min-w-0 break-all">
                        {auditKindLabel(entry.kind)}
                      </span>
                      <span className="shrink-0 tabular-nums">
                        {formatTime(entry.ts)}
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
