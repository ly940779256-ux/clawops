import type { SidecarConfig } from "./config.ts";
import { runOpenClaw } from "./openclaw.ts";

export interface ChannelProbe {
  id: string;
  ok: boolean;
  error: string | null;
}

function extractJson(text: string): unknown | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

export async function probeChannels(
  config: SidecarConfig,
): Promise<ChannelProbe[]> {
  const result = await runOpenClaw(
    config,
    ["channels", "status", "--probe", "--json"],
    { timeoutMs: 40_000 },
  );
  const parsed = extractJson(result.stdout) as {
    channels?: Record<
      string,
      {
        configured?: boolean;
        probe?: { ok?: boolean; error?: string };
        lastError?: string | null;
      }
    >;
  } | null;
  if (!parsed?.channels) return [];

  return Object.entries(parsed.channels)
    .filter(([, value]) => value.configured !== false)
    .map(([id, value]) => ({
      id,
      ok: value.probe?.ok === true,
      error: value.probe?.error ?? value.lastError ?? null,
    }));
}
