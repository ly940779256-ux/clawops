import { Link } from "react-router-dom";
import { QRCodeSVG } from "qrcode.react";
import { api, usePolling } from "../api";
import { useI18n } from "../i18n";
import {
  confirmUrl,
  formatTime,
  isLoopbackHost,
  STATUS_LABEL,
} from "../lib";
import {
  Card,
  Empty,
  ErrorNotice,
  LoadingNotice,
  PageHeader,
  StatusBadge,
  TextLink,
} from "../ui";

export function InstancesPage() {
  const { locale, t } = useI18n();
  const { data, error, refresh } = usePolling(
    async () => {
      const [instances, tasks] = await Promise.all([
        api.instances(),
        api.tasks(),
      ]);
      return { instances, tasks };
    },
    { intervalMs: 5000 },
  );
  const origin =
    typeof window === "undefined" ? "" : window.location.origin;
  const loopback =
    typeof window !== "undefined" && isLoopbackHost(window.location.hostname);

  return (
    <div>
      <PageHeader
        title={t("实例管理", "Instances")}
        description={t(
          "渠道健康、边车状态与手机确认入口",
          "Channel health, sidecar status, and mobile approval access",
        )}
        action={
          data ? (
            <span className="text-xs tabular-nums text-slate-400">
              {t("{count} 个实例", "{count} instance(s)", {
                count: data.instances.length,
              })}
            </span>
          ) : undefined
        }
      />
      {error ? <ErrorNotice message={error} onRetry={refresh} /> : null}
      {!data && !error ? <LoadingNotice /> : null}
      {data && data.instances.length === 0 ? (
        <Empty
          action={
            <TextLink to="/onboard">
              {t("接入第一只龙虾", "Onboard your first OpenClaw")}
            </TextLink>
          }
        >
          {t(
            "还没有实例接入。创建接入实例并在本机执行命令后，它会自动出现在这里。",
            "No instances connected. Create one and run the connector locally; it will appear here automatically.",
          )}
        </Empty>
      ) : null}

      <div className="space-y-4">
        {data?.instances.map((instance) => {
          const pending = data.tasks.filter(
            (task) =>
              task.instance_id === instance.instance_id &&
              task.status === "pending_confirm",
          );
          const qrTask = pending[0];
          const qrUrl = qrTask ? confirmUrl(qrTask.task_id, origin) : "";
          const sidecar = instance.sidecar;
          return (
            <Card key={instance.instance_id}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="min-w-0 break-words text-base font-semibold text-white">
                      {instance.display_name || instance.instance_id}
                    </span>
                    <StatusBadge status={instance.status} />
                  </div>
                  <div className="mt-1 break-all font-mono text-xs text-slate-400">
                    {instance.instance_id}
                  </div>
                </div>
                <span className="text-xs tabular-nums text-slate-400">
                  {t("最后心跳", "Last heartbeat")}{" "}
                  {formatTime(instance.last_heartbeat_ts, locale)}
                </span>
              </div>

              <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                <div className="min-w-0">
                  <div className="text-xs text-slate-400">
                    {t("渠道", "Channels")}
                  </div>
                  <div className="mt-1 space-y-1 text-sm">
                    {instance.channels.length === 0 ? (
                      <span className="text-slate-400">
                        {t("尚未上报", "Not reported")}
                      </span>
                    ) : null}
                    {instance.channels.map((channel, index) => (
                      <div
                        key={`${channel.name}-${index}`}
                        className="break-words text-slate-200"
                      >
                        <span
                          className={
                            channel.ok ? "text-emerald-300" : "text-red-300"
                          }
                        >
                          {channel.ok ? t("正常", "OK") : t("异常", "Error")}
                        </span>{" "}
                        · {channel.name}
                      </div>
                    ))}
                  </div>
                </div>
                <div className="min-w-0">
                  <div className="text-xs text-slate-400">
                    {t("边车", "Sidecar")}
                  </div>
                  <div className="mt-1 space-y-1 text-sm text-slate-200">
                    <div className="break-words">
                      {t("版本", "Version")}{" "}
                      {sidecar ? sidecar.version : t("未上报", "Not reported")}
                    </div>
                    <div>
                      {t("重启", "Restarts")}{" "}
                      {sidecar
                        ? t("{count} 次", "{count}", { count: sidecar.restarts })
                        : t("未上报", "Not reported")}
                    </div>
                    <div>
                      outbox{" "}
                      {sidecar
                        ? sidecar.outbox_depth
                        : t("未上报", "Not reported")}
                    </div>
                  </div>
                </div>
                <div className="min-w-0">
                  <div className="text-xs text-slate-400">
                    {t("连接", "Connection")}
                  </div>
                  <div className="mt-1 space-y-1 text-sm text-slate-200">
                    <div>
                      Gateway{" "}
                      {sidecar
                        ? sidecar.gateway_ok
                          ? t("健康", "Healthy")
                          : t("异常", "Error")
                        : t("未上报", "Not reported")}
                    </div>
                    <div>
                      {t("插件", "Plugin")}{" "}
                      {sidecar
                        ? sidecar.plugin_connected
                          ? t("已连接", "Connected")
                          : t("未连接", "Disconnected")
                        : t("未上报", "Not reported")}
                    </div>
                    <div>
                      {t("待处理", "Pending")} {instance.pending_tasks}
                    </div>
                  </div>
                </div>
                <div className="min-w-0">
                  <div className="text-xs text-slate-400">
                    {t("手机确认", "Mobile approval")}
                  </div>
                  {qrTask ? (
                    <div className="mt-2 space-y-2">
                      <div className="inline-flex rounded-lg bg-white p-2">
                        <QRCodeSVG
                          value={qrUrl}
                          size={140}
                          marginSize={4}
                          title={t(
                            "确认任务 {id}",
                            "Approve task {id}",
                            { id: qrTask.task_id },
                          )}
                        />
                      </div>
                      <div className="break-all font-mono text-[11px] text-slate-400">
                        {qrUrl}
                      </div>
                      <div className="break-words text-xs text-slate-300">
                        {t("首个待确认：", "First pending: ")}
                        {qrTask.card?.title ?? qrTask.task_id}
                      </div>
                      {pending.length > 1 ? (
                        <div className="text-xs text-slate-400">
                          {t(
                            "另有 {count} 个待确认任务，可在下方列表打开。",
                            "{count} more pending task(s) are available in the list below.",
                            { count: pending.length - 1 },
                          )}
                        </div>
                      ) : null}
                      {loopback ? (
                        <div className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] leading-5 text-amber-200">
                          {t(
                            "当前地址是 localhost，手机无法访问。请用局域网 IP 打开控制台后再扫码。",
                            "The console is using localhost, which a phone cannot reach. Open it through a LAN IP before scanning.",
                          )}
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    <div className="mt-2 text-sm text-slate-400">
                      {t("当前没有待确认任务", "No pending approvals")}
                    </div>
                  )}
                </div>
              </div>

              {pending.length > 0 ? (
                <div className="mt-4 border-t border-line/60 pt-3">
                  <div className="text-xs text-slate-400">
                    {t("待确认任务", "Pending tasks")}
                  </div>
                  <div className="mt-1 space-y-1">
                    {pending.map((task) => (
                      <div
                        key={task.task_id}
                        className="flex min-w-0 flex-col gap-1 border-b border-line/30 py-1 last:border-0 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0">
                          <Link
                            to={`/tasks/${task.task_id}`}
                            className="inline-flex min-h-11 items-center break-words text-sm text-accent underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 focus-visible:ring-offset-2 focus-visible:ring-offset-ink"
                          >
                            {task.card?.title ?? STATUS_LABEL[task.status]}
                          </Link>
                          <div className="break-all font-mono text-[11px] text-slate-400">
                            {task.task_id}
                          </div>
                        </div>
                        <TextLink to={`/confirm/${task.task_id}`} muted>
                          {t("打开确认页", "Open approval page")}
                        </TextLink>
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
