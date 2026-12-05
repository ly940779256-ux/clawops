import { useEffect, useState, type FormEvent } from "react";
import { api, usePolling, type OnboardingResult } from "../api";
import { useI18n } from "../i18n";
import { buildOnboardScript, formatTime } from "../lib";
import {
  Card,
  Empty,
  ErrorNotice,
  LoadingNotice,
  PageHeader,
  StatusBadge,
} from "../ui";

const FOCUS =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 focus-visible:ring-offset-2 focus-visible:ring-offset-ink";

export function OnboardPage() {
  const { locale, t } = useI18n();
  const { data, error, refresh, loading } = usePolling(
    () => api.instances(),
    { intervalMs: 5000 },
  );
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [result, setResult] = useState<OnboardingResult | null>(null);
  const [copied, setCopied] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const [cloudUrl, setCloudUrl] = useState("");

  useEffect(() => {
    let active = true;
    void api
      .meta()
      .then((meta) => {
        if (active) setCloudUrl(meta.cloud_url);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const created = result?.instance
    ? data?.find(
        (entry) => entry && entry.instance_id === result.instance.instance_id,
      )
    : undefined;

  const download = () => {
    if (!result?.instance || !cloudUrl) return;
    try {
      const script = buildOnboardScript({
        cloudUrl,
        instanceId: result.instance.instance_id,
        instanceToken: result.instance_token,
      });
      const blob = new Blob([script], { type: "application/octet-stream" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `clawops-onboard-${result.instance.instance_id}.cmd`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setDownloaded(true);
    } catch (caught) {
      setCreateError(
        caught instanceof Error
          ? caught.message
          : t("生成接入脚本失败，请重试", "Could not build the onboarding script."),
      );
    }
  };

  const create = async (event: FormEvent) => {
    event.preventDefault();
    const clean = name.trim();
    if (!clean) return;
    setCreating(true);
    setCreateError(null);
    try {
      const next = await api.createInstance(clean);
      setResult(next);
      setName("");
      setCopied(false);
      setDownloaded(false);
      refresh();
    } catch (caught) {
      setCreateError(
        caught instanceof Error
          ? caught.message
          : t("创建实例失败，请重试", "Could not create the instance. Try again."),
      );
    } finally {
      setCreating(false);
    }
  };

  const rotate = async (instanceId: string) => {
    if (
      !window.confirm(
        t(
          "重置后旧令牌立即失效，正在运行的边车会失去连接；需要重启 OpenClaw Gateway 才会使用新令牌。确定继续吗？",
          "Resetting immediately invalidates the old token and disconnects the running sidecar. Restart the OpenClaw Gateway to apply the new token. Continue?",
        ),
      )
    ) {
      return;
    }
    setCreateError(null);
    try {
      const next = await api.rotateInstanceToken(instanceId);
      setResult(next);
      setCopied(false);
      setDownloaded(false);
      refresh();
    } catch (caught) {
      setCreateError(
        caught instanceof Error
          ? caught.message
          : t("令牌重置失败，请重试", "Could not reset the token. Try again."),
      );
    }
  };

  const copy = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.setup_command);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div>
      <PageHeader
        title={t("接入 OpenClaw", "Onboard OpenClaw")}
        description={t(
          "创建接入身份，下载一键脚本并在运行 OpenClaw 的电脑上双击运行",
          "Create an access identity, download the one-click script, and run it on the machine hosting OpenClaw.",
        )}
      />

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(320px,0.72fr)]">
        <Card>
          <h2 className="text-base font-semibold text-white">
            {t("1. 创建接入实例", "1. Create an instance")}
          </h2>
          <p className="mt-1 text-sm leading-6 text-slate-400">
            {t(
              "实例用于隔离任务、审计和病例。创建后生成一次性展示的接入令牌。",
              "An instance isolates tasks, audits, and cases. A one-time access token is shown after creation.",
            )}
          </p>
          <form className="mt-4 flex flex-col gap-2 sm:flex-row" onSubmit={create}>
            <label className="min-w-0 flex-1">
              <span className="sr-only">{t("实例名称", "Instance name")}</span>
              <input
                required
                maxLength={60}
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={t("例如：我的主力龙虾", "e.g. My main OpenClaw")}
                className={`min-h-11 w-full rounded-lg border border-line bg-ink/70 px-3 text-sm text-white placeholder:text-slate-500 ${FOCUS}`}
              />
            </label>
            <button
              type="submit"
              disabled={creating || !name.trim()}
              className={`min-h-11 rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-ink transition hover:brightness-110 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400 ${FOCUS}`}
            >
              {creating
                ? t("创建中…", "Creating…")
                : t("创建接入", "Create instance")}
            </button>
          </form>
          {createError ? (
            <div className="mt-4">
              <ErrorNotice
                message={createError}
                onDismiss={() => setCreateError(null)}
              />
            </div>
          ) : null}

          {result ? (
            <div className="mt-5 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-emerald-200">
                    {t("实例已创建：", "Instance created: ")}
                    {result.instance.display_name}
                  </div>
                  <div className="mt-1 break-all font-mono text-xs text-slate-400">
                    {result.instance.instance_id}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={download}
                    disabled={!cloudUrl}
                    className={`min-h-11 rounded-lg bg-accent px-3 text-sm font-semibold text-ink transition hover:brightness-110 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400 ${FOCUS}`}
                  >
                    {downloaded
                      ? t("已下载，请双击运行", "Downloaded. Double-click to run.")
                      : t("下载一键接入脚本", "Download one-click script")}
                  </button>
                  <button
                    type="button"
                    onClick={copy}
                    className={`min-h-11 rounded-lg border border-emerald-500/40 px-3 text-sm text-emerald-200 transition hover:bg-emerald-500/10 ${FOCUS}`}
                  >
                    {copied
                      ? t("已复制", "Copied")
                      : t("复制接入命令", "Copy command")}
                  </button>
                </div>
              </div>

              <div className="mt-4 rounded-lg border border-line/70 bg-ink/40 p-3">
                <div className="text-xs font-medium text-slate-300">
                  {t("2. 双击下载的脚本", "2. Double-click the downloaded script")}
                </div>
                <p className="mt-1 text-xs leading-5 text-slate-400">
                  {t(
                    "脚本会自动下载接入包、安装插件与边车、写入令牌并重启 Gateway，运行结束后自动删除；失败时会暂停并显示错误。",
                    "The script downloads the connector, installs the plugin and sidecar, writes the token, and restarts the Gateway. It deletes itself afterwards and pauses on errors.",
                  )}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-300">
                  <span>{t("当前状态", "Status")}</span>
                  {created ? (
                    <>
                      <StatusBadge status={created.status} />
                      <span className="text-slate-400">
                        {created.status === "online"
                          ? t("已上线", "Online")
                          : t("等待首次心跳", "Waiting for the first heartbeat")}
                      </span>
                    </>
                  ) : (
                    <span className="text-slate-400">
                      {t("等待实例上报", "Waiting for the instance")}
                    </span>
                  )}
                </div>
              </div>

              <details className="mt-3 rounded-lg border border-line/70 bg-ink/40 px-3 py-2">
                <summary className="cursor-pointer text-xs text-slate-300">
                  {t("手动接入（技术用户）", "Manual onboarding (technical users)")}
                </summary>
                <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-line bg-ink/80 p-3 font-mono text-xs leading-6 text-sky-200">
                  {result.setup_command}
                </pre>
              </details>

              <details className="mt-3 rounded-lg border border-line/70 bg-ink/40 px-3 py-2">
                <summary className="cursor-pointer text-xs text-slate-300">
                  {t("查看一次性接入令牌", "Show one-time access token")}
                </summary>
                <div className="mt-2 break-all font-mono text-xs text-slate-400">
                  {result.instance_token}
                </div>
              </details>

              <div className="mt-3 space-y-1 text-xs leading-5 text-amber-200">
                <div>
                  {t(
                    "下载的脚本包含一次性接入令牌，运行后自动删除；请勿转发或长期保留。",
                    "The downloaded script contains the one-time token and deletes itself after running. Do not forward or keep it.",
                  )}
                </div>
                <div>
                  {t(
                    "令牌只显示这一次。丢失后请在下方实例列表中重置。",
                    "The token is shown only once. Reset it from the instance list below if lost.",
                  )}
                </div>
                <div>
                  {t(
                    "重置令牌后需要重启 Gateway，边车才会使用新令牌。",
                    "After resetting the token, restart the Gateway so the sidecar picks it up.",
                  )}
                </div>
                <div>
                  {t(
                    "安装器由云平台直接下发，本机只需已安装 OpenClaw 与 Node.js。",
                    "The cloud serves the connector directly. The machine only needs OpenClaw and Node.js.",
                  )}
                </div>
              </div>
            </div>
          ) : null}
        </Card>

        <Card>
          <h2 className="text-base font-semibold text-white">
            {t("接入流程", "How onboarding works")}
          </h2>
          <ol className="mt-4 space-y-4 text-sm leading-6 text-slate-300">
            <li>
              <span className="font-semibold text-white">
                {t("1. 创建实例", "1. Create an instance")}
              </span>
              <div className="text-slate-400">
                {t(
                  "云端生成实例 ID 与一次性令牌。",
                  "The cloud generates an instance ID and one-time token.",
                )}
              </div>
            </li>
            <li>
              <span className="font-semibold text-white">
                {t("2. 双击接入脚本", "2. Run the one-click script")}
              </span>
              <div className="text-slate-400">
                {t(
                  "自动安装插件与边车，并写入云端地址和接入令牌。",
                  "Installs the companion plugin and sidecar, then writes the cloud URL and token.",
                )}
              </div>
            </li>
            <li>
              <span className="font-semibold text-white">
                {t("3. 自动重启 Gateway", "3. Gateway restarts automatically")}
              </span>
              <div className="text-slate-400">
                {t(
                  "插件拉起边车，心跳出现后实例变为在线；失败时脚本会提示手动重启。",
                  "The plugin starts the sidecar; the instance comes online after the first heartbeat. If the restart fails, the script tells you how to run it manually.",
                )}
              </div>
            </li>
          </ol>
          <div className="mt-5 rounded-lg border border-line/70 bg-ink/40 p-3 text-xs leading-5 text-slate-400">
            {t(
              "连接始终由你的机器主动出站发起，不需要公网 IP，也不会把 Gateway 端口暴露到公网。",
              "Connections are always initiated outbound by your machine. No public IP is required, and the Gateway port is never exposed publicly.",
            )}
          </div>
        </Card>
      </div>

      <div className="mt-6">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-white">
            {t("我的实例", "My instances")}
          </h2>
          <span className="text-xs text-slate-400">
            {data
              ? t("{count} 个", "{count}", { count: data.length })
              : ""}
          </span>
        </div>
        {error ? <ErrorNotice message={error} onRetry={refresh} /> : null}
        {loading && !data ? <LoadingNotice /> : null}
        {data && data.length === 0 ? (
          <Empty>
            {t(
              "还没有实例，先在上方创建一个接入。",
              "No instances yet. Create one above to get started.",
            )}
          </Empty>
        ) : null}
        <div className="space-y-3">
          {data?.map((instance) => (
            <Card key={instance.instance_id}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-white">
                      {instance.display_name || instance.instance_id}
                    </span>
                    <StatusBadge status={instance.status} />
                  </div>
                  <div className="mt-1 break-all font-mono text-xs text-slate-400">
                    {instance.instance_id}
                  </div>
                  <div className="mt-1 text-xs text-slate-400">
                    {t("最后心跳", "Last heartbeat")}{" "}
                    {formatTime(instance.last_heartbeat_ts, locale)}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {result?.instance &&
                  result.instance.instance_id === instance.instance_id ? (
                    <button
                      type="button"
                      onClick={download}
                      disabled={!cloudUrl}
                      className={`min-h-11 rounded-lg bg-accent px-3 text-xs font-semibold text-ink transition hover:brightness-110 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400 ${FOCUS}`}
                    >
                      {downloaded
                        ? t("已下载，请双击运行", "Downloaded. Double-click to run.")
                        : t("下载接入脚本", "Download script")}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => void rotate(instance.instance_id)}
                    className={`min-h-11 rounded-lg border border-line px-3 text-xs text-slate-300 transition hover:bg-white/5 ${FOCUS}`}
                  >
                    {t("重置接入令牌", "Reset access token")}
                  </button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      </div>
    </div>
  );
}
