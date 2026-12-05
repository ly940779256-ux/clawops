import { useState, type FormEvent } from "react";
import { api, usePolling, type OnboardingResult } from "../api";
import { useI18n } from "../i18n";
import { formatTime } from "../lib";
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
          "重置后旧令牌会立即失效，已连接的边车需要重新接入。确定继续吗？",
          "Resetting immediately invalidates the old token and requires reconnecting the sidecar. Continue?",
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
          "为这台龙虾创建接入身份，然后在运行 OpenClaw 的电脑上执行接入命令",
          "Create an access identity, then run the connector command on the machine hosting OpenClaw.",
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
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold text-emerald-200">
                    {t("实例已创建：", "Instance created: ")}
                    {result.instance.display_name}
                  </div>
                  <div className="mt-1 break-all font-mono text-xs text-slate-400">
                    {result.instance.instance_id}
                  </div>
                </div>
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

              <div className="mt-4">
                <div className="text-xs font-medium text-slate-300">
                  {t(
                    "2. 在 OpenClaw 所在电脑执行",
                    "2. Run on the machine hosting OpenClaw",
                  )}
                </div>
                <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-line bg-ink/80 p-3 font-mono text-xs leading-6 text-sky-200">
                  {result.setup_command}
                </pre>
              </div>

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
                    "令牌只显示这一次。丢失后请在下方实例列表中重置。",
                    "The token is shown only once. Reset it from the instance list below if lost.",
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
                {t("2. 本机执行命令", "2. Run the connector locally")}
              </span>
              <div className="text-slate-400">
                {t(
                  "安装伴侣插件与边车，并写入云端地址和接入令牌。",
                  "Installs the companion plugin and sidecar with the cloud URL and token.",
                )}
              </div>
            </li>
            <li>
              <span className="font-semibold text-white">
                {t("3. 重启 Gateway", "3. Restart the Gateway")}
              </span>
              <div className="text-slate-400">
                {t(
                  "插件自动拉起边车，心跳出现后实例变为在线。",
                  "The plugin starts the sidecar; the instance comes online after its first heartbeat.",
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
                <button
                  type="button"
                  onClick={() => void rotate(instance.instance_id)}
                  className={`min-h-11 rounded-lg border border-line px-3 text-xs text-slate-300 transition hover:bg-white/5 ${FOCUS}`}
                >
                  {t("重置接入令牌", "Reset access token")}
                </button>
              </div>
            </Card>
          ))}
        </div>
      </div>
    </div>
  );
}
