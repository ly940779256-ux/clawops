import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { setApiLocale } from "./api";

export type Locale = "zh" | "en";

const STORAGE_KEY = "clawops.locale";

interface I18nValue {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: (
    zh: string,
    en: string,
    values?: Record<string, string | number>,
  ) => string;
}

const I18nContext = createContext<I18nValue | null>(null);

function initialLocale(): Locale {
  try {
    const fromUrl = new URLSearchParams(window.location.search).get("lang");
    if (fromUrl === "zh" || fromUrl === "en") return fromUrl;
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === "zh" || saved === "en") return saved;
  } catch {
    // localStorage may be unavailable in hardened browser contexts
  }
  return "zh";
}

function interpolate(
  template: string,
  values: Record<string, string | number> | undefined,
): string {
  if (!values) return template;
  return Object.entries(values).reduce(
    (text, [key, value]) => text.replaceAll(`{${key}}`, String(value)),
    template,
  );
}

export function translate(
  locale: Locale,
  zh: string,
  en: string,
  values?: Record<string, string | number>,
): string {
  return interpolate(locale === "zh" ? zh : en, values);
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(() => {
    const initial = initialLocale();
    setApiLocale(initial);
    return initial;
  });

  useEffect(() => {
    document.documentElement.lang = locale === "zh" ? "zh-CN" : "en";
    document.title = locale === "zh" ? "ClawOps 控制台" : "ClawOps Console";
    setApiLocale(locale);
    try {
      window.localStorage.setItem(STORAGE_KEY, locale);
      const url = new URL(window.location.href);
      url.searchParams.set("lang", locale);
      window.history.replaceState(null, "", url);
    } catch {
      // Keep the in-memory preference if storage is unavailable.
    }
  }, [locale]);

  const value = useMemo<I18nValue>(
    () => ({
      locale,
      setLocale: setLocaleState,
      t: (zh, en, values) => translate(locale, zh, en, values),
    }),
    [locale],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const value = useContext(I18nContext);
  if (!value) throw new Error("useI18n must be used inside I18nProvider");
  return value;
}

export function LanguageToggle({ className = "" }: { className?: string }) {
  const { locale, setLocale, t } = useI18n();
  return (
    <button
      type="button"
      onClick={() => setLocale(locale === "zh" ? "en" : "zh")}
      title={t("切换到英文", "Switch to Chinese")}
      aria-label={t("切换到英文", "Switch to Chinese")}
      className={`inline-flex min-h-9 items-center rounded-lg border border-line px-3 text-xs font-medium text-slate-300 transition hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 focus-visible:ring-offset-2 focus-visible:ring-offset-ink ${className}`}
    >
      {locale === "zh" ? "EN" : "中文"}
    </button>
  );
}
