import { useState, type FormEvent } from "react";
import { Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../auth";
import { LanguageToggle, useI18n } from "../i18n";

const FOCUS =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 focus-visible:ring-offset-2 focus-visible:ring-offset-ink";

function safeNext(value: string | null): string {
  return value && value.startsWith("/") && !value.startsWith("//") ? value : "/";
}

export function LoginPage() {
  const { user, loading, login, signup } = useAuth();
  const { t } = useI18n();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const next = safeNext(params.get("next"));
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (!loading && user) return <Navigate to={next} replace />;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (mode === "signup") {
        await signup(username.trim(), password);
      } else {
        await login(username.trim(), password);
      }
      navigate(next, { replace: true });
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : t("操作失败，请重试", "Action failed. Try again."),
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="relative min-h-dvh bg-ink text-slate-100">
      <div className="absolute right-4 top-4 z-10">
        <LanguageToggle />
      </div>
      <div className="mx-auto grid min-h-dvh max-w-6xl lg:grid-cols-[1.05fr_0.95fr]">
        <section className="relative hidden overflow-hidden border-r border-line/70 px-12 py-16 lg:flex lg:flex-col lg:justify-between">
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-[radial-gradient(circle_at_78%_18%,rgba(255,122,69,0.2),transparent_42%)]"
          />
          <div className="relative">
            <div className="text-sm font-bold tracking-[0.24em] text-accent">
              CLAWOPS · OPERATIONS
            </div>
            <h1 className="mt-10 max-w-lg text-5xl font-extrabold leading-tight text-white">
              {t("龙虾坏了，", "OpenClaw breaks.")}
              <br />
              {t("不用自己修。", "You shouldn't have to.")}
            </h1>
            <p className="mt-6 max-w-md text-base leading-7 text-slate-300">
              {t(
                "独立边车守护 OpenClaw。故障用人话解释，用户确认后修复并自检，每一次结果都留下可查证据。",
                "An independent sidecar watches OpenClaw, explains failures in plain language, and repairs only after approval — with verifiable evidence for every action.",
              )}
            </p>
          </div>
          <div className="relative grid gap-3 text-sm text-slate-300">
            {[
              t(
                "模型 Key 与日志原文留在你的机器",
                "Model keys and raw logs stay on your machine",
              ),
              t("修复必须先由你确认", "Every repair requires your approval"),
              t(
                "病例库只沉淀经验，不训练模型",
                "The case library learns from outcomes, not model training",
              ),
            ].map((item) => (
              <div key={item} className="flex items-center gap-3">
                <span className="h-1.5 w-1.5 rounded-full bg-accent" />
                {item}
              </div>
            ))}
          </div>
        </section>

        <section className="flex items-center justify-center px-5 py-12 sm:px-10">
          <div className="w-full max-w-md">
            <div className="mb-8 lg:hidden">
              <div className="text-xl font-bold text-white">ClawOps</div>
              <div className="mt-1 text-xs text-slate-400">
                {t(
                  "本地部署 · 边车守护 · 病例自进化",
                  "Local-first · Guardian sidecar · Case learning",
                )}
              </div>
            </div>

            <div className="rounded-2xl border border-line/80 bg-panel/80 p-6 shadow-2xl shadow-black/20 sm:p-8">
              <h2 className="text-2xl font-bold text-white">
                {mode === "login"
                  ? t("登录控制台", "Sign in")
                  : t("创建账号", "Create account")}
              </h2>
              <p className="mt-2 text-sm leading-6 text-slate-400">
                {mode === "login"
                  ? t(
                      "登录后管理你的 OpenClaw 实例与修复任务。",
                      "Sign in to manage your OpenClaw instances and repairs.",
                    )
                  : t(
                      "账号用于隔离实例、任务和审计记录。",
                      "Accounts isolate instances, tasks, and audit records.",
                    )}
              </p>

              <form className="mt-6 space-y-4" onSubmit={submit}>
                <label className="block">
                  <span className="mb-1.5 block text-sm text-slate-300">
                    {t("用户名", "Username")}
                  </span>
                  <input
                    autoComplete="username"
                    required
                    minLength={3}
                    maxLength={32}
                    pattern="[A-Za-z0-9_-]+"
                    value={username}
                    onChange={(event) => setUsername(event.target.value)}
                    className={`min-h-11 w-full rounded-lg border border-line bg-ink/70 px-3 text-sm text-white placeholder:text-slate-500 ${FOCUS}`}
                    placeholder={t("例如 alice", "e.g. alice")}
                  />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-sm text-slate-300">
                    {t("密码", "Password")}
                  </span>
                  <input
                    type="password"
                    autoComplete={
                      mode === "login" ? "current-password" : "new-password"
                    }
                    required
                    minLength={8}
                    maxLength={128}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    className={`min-h-11 w-full rounded-lg border border-line bg-ink/70 px-3 text-sm text-white placeholder:text-slate-500 ${FOCUS}`}
                    placeholder={t("至少 8 个字符", "At least 8 characters")}
                  />
                </label>

                {error ? (
                  <div
                    role="alert"
                    className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-200"
                  >
                    {error}
                  </div>
                ) : null}

                <button
                  type="submit"
                  disabled={submitting}
                  className={`min-h-11 w-full rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-ink transition hover:brightness-110 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-400 ${FOCUS}`}
                >
                  {submitting
                    ? t("请稍候…", "Please wait…")
                    : mode === "login"
                      ? t("登录", "Sign in")
                      : t("创建账号并登录", "Create account and sign in")}
                </button>
              </form>

              <button
                type="button"
                onClick={() => {
                  setMode((current) =>
                    current === "login" ? "signup" : "login",
                  );
                  setError(null);
                }}
                className={`mt-4 min-h-11 w-full rounded-lg px-3 text-sm text-slate-400 transition hover:bg-white/5 hover:text-slate-200 ${FOCUS}`}
              >
                {mode === "login"
                  ? t("没有账号？创建一个", "No account? Create one")
                  : t("已有账号？返回登录", "Already have an account? Sign in")}
              </button>
            </div>

            <p className="mt-5 text-center text-xs leading-5 text-slate-500">
              {t(
                "当前为私有部署版本，请勿直接暴露到公网。",
                "Private deployment only. Do not expose it directly to the public internet.",
              )}
            </p>
          </div>
        </section>
      </div>
    </main>
  );
}
