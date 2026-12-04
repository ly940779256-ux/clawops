import { Link } from "react-router-dom";
import { QRCodeSVG } from "qrcode.react";
import { api, formatTime, STATUS_LABEL, usePolling } from "../api";
import { Card, ErrorNotice, PageHeader, StatusBadge } from "../ui";

export function InstancesPage() {
  const { data, error, loading, refresh } = usePolling(async () => {
    const [instances, tasks] = await Promise.all([
      api.instances(),
      api.tasks(),
    ]);
    return { instances, tasks };
  }, 5000);

  return (
    <div>
      <PageHeader
        title="实例管理"
        description="渠道健康、边车状态与手机确认入口"
      />
      {error ? <ErrorNotice message={error} onRetry={refresh} /> : null}
      {loading && !data ? <p className="text-sm text-slate-400">加载中…</p> : null}
      <div className="space-y-4">
        {data?.instances.map((instance) => {
          const pending = data.tasks.filter(
            (task) =>
              task.instance_id === instance.instance_id &&
              task.status === "pending_confirm",
          );
          return (
            <Card key={instance.instance_id}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-base text-white">
                    {instance.instance_id}
                  </span>
                  <StatusBadge status={instance.status} />
                </div>
                <span className="text-xs text-slate-400">
                  最后心跳 {formatTime(instance.last_heartbeat_ts)}
                </span>
              </div>

              <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                <div>
                  <div className="text-xs text-slate-500">渠道</div>
                  <div className="mt-1 space-y-1 text-sm">
                    {instance.channels.length === 0 ? (
                      <span className="text-slate-400">尚未上报</span>
                    ) : null}
                    {instance.channels.map((channel) => (
                      <div key={channel.name} className="text-slate-200">
                        {channel.ok ? "正常" : "异常"} · {channel.name}
                      </div>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">边车</div>
                  <div className="mt-1 space-y-1 text-sm text-slate-200">
                    <div>版本 {instance.sidecar?.version ?? "—"}</div>
                    <div>重启 {instance.sidecar?.restarts ?? "—"} 次</div>
                    <div>outbox {instance.sidecar?.outbox_depth ?? "—"}</div>
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">连接</div>
                  <div className="mt-1 space-y-1 text-sm text-slate-200">
                    <div>
                      Gateway {instance.sidecar?.gateway_ok ? "健康" : "异常"}
                    </div>
                    <div>
                      插件{" "}
                      {instance.sidecar?.plugin_connected ? "已连接" : "未连接"}
                    </div>
                    <div>待处理 {instance.pending_tasks}</div>
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">手机确认</div>
                  {pending.length > 0 ? (
                    <div className="mt-2 inline-flex rounded-lg bg-white p-2">
                      <QRCodeSVG
                        size={96}
                        value={`${window.location.origin}/confirm/${pending[0]?.task_id ?? ""}`}
                      />
                    </div>
                  ) : (
                    <div className="mt-2 text-sm text-slate-400">
                      当前没有待确认任务
                    </div>
                  )}
                </div>
              </div>

              {pending.length > 0 ? (
                <div className="mt-4 border-t border-line/60 pt-3">
                  <div className="text-xs text-slate-500">待确认任务</div>
                  <div className="mt-2 space-y-2">
                    {pending.map((task) => (
                      <div
                        key={task.task_id}
                        className="flex flex-wrap items-center justify-between gap-2 text-sm"
                      >
                        <Link
                          to={`/tasks/${task.task_id}`}
                          className="text-accent"
                        >
                          {task.card?.title ?? STATUS_LABEL[task.status]}
                        </Link>
                        <Link
                          to={`/confirm/${task.task_id}`}
                          className="text-xs text-slate-400"
                        >
                          打开确认页
                        </Link>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </Card>
          );
        })}
      </div>
    </div>
  );
}
