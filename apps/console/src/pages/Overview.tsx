import { Link } from "react-router-dom";
import { api, formatTime, usePolling } from "../api";
import { Card, ErrorNotice, PageHeader, StatusBadge } from "../ui";

export function OverviewPage() {
  const { data, error, loading, refresh } = usePolling(async () => {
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
      {loading && !data ? (
        <p className="text-sm text-slate-400">加载中…</p>
      ) : null}

      {data ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Card>
              <div className="text-xs text-slate-400">在线实例</div>
              <div className="mt-2 text-3xl font-bold text-white">
                {data.instances.filter((item) => item.status !== "offline").length}
                <span className="ml-1 text-base font-normal text-slate-500">
                  / {data.instances.length}
                </span>
              </div>
            </Card>
            <Card>
              <div className="text-xs text-slate-400">病例总数</div>
              <div className="mt-2 text-3xl font-bold text-white">
                {data.stats.cases_total}
              </div>
            </Card>
            <Card>
              <div className="text-xs text-slate-400">历史成功率</div>
              <div className="mt-2 text-3xl font-bold text-emerald-300">
                {data.stats.success_rate === null
                  ? "—"
                  : `${(data.stats.success_rate * 100).toFixed(1)}%`}
              </div>
            </Card>
            <Card>
              <div className="text-xs text-slate-400">active 规则</div>
              <div className="mt-2 text-3xl font-bold text-accent">
                {data.stats.rules.active}
              </div>
            </Card>
          </div>

          <div className="mt-5 grid gap-4 xl:grid-cols-5">
            <section className="xl:col-span-3">
              <h2 className="mb-2 text-sm font-semibold text-slate-300">实例</h2>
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
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-sm text-white">
                          {instance.instance_id}
                        </span>
                        <StatusBadge status={instance.status} />
                      </div>
                      <span className="text-xs text-slate-400">
                        心跳 {formatTime(instance.last_heartbeat_ts)}
                      </span>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-400">
                      <span>
                        渠道：{instance.channels.length
                          ? instance.channels
                              .map((channel) => `${channel.name}${channel.ok ? "正常" : "异常"}`)
                              .join("、")
                          : "未知"}
                      </span>
                      <span>
                        边车：{instance.sidecar ? `v${instance.sidecar.version}` : "未上报"}
                      </span>
                      <span>
                        Gateway：{instance.sidecar?.gateway_ok ? "健康" : "异常"}
                      </span>
                      <span>待处理任务：{instance.pending_tasks}</span>
                    </div>
                  </Card>
                ))}
              </div>
            </section>

            <section className="xl:col-span-2">
              <div className="mb-2 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-300">最近动作</h2>
                <Link to="/audit" className="text-xs text-accent">
                  查看全部
                </Link>
              </div>
              <Card className="space-y-3">
                {data.audits.length === 0 ? (
                  <p className="text-sm text-slate-400">暂无审计记录。</p>
                ) : null}
                {data.audits.map((entry) => (
                  <div key={entry.id} className="border-b border-line/40 pb-2 last:border-0 last:pb-0">
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                      <span>{entry.kind}</span>
                      <span>{formatTime(entry.ts)}</span>
                    </div>
                    <div className="mt-1 text-sm text-slate-200">{entry.summary}</div>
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
