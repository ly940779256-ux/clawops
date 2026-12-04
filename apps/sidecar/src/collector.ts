import {
  fingerprintFor,
  type ChannelHealth,
  type FaultKind,
  type FaultPayload,
  type FaultSignature,
} from "@clawops/contract";

export interface HookEnvelope {
  hook: string;
  instance_id: string;
  ts: number;
  data: Record<string, unknown>;
}

export interface FaultCandidate {
  signature: FaultSignature;
  severity: "warn" | "critical";
  payload: FaultPayload;
}

interface ToolFailureWindow {
  count: number;
  startedAt: number;
  emitted: boolean;
  lastError: string;
}

interface ChannelFailureWindow extends ToolFailureWindow {}

interface SubagentRecord {
  id: string;
  runId: string | null;
  spawnedAt: number;
  tokens: number;
  lastTokenAt: number;
  emitted: boolean;
}

const TOOL_LOOP_WINDOW_SEC = 120;
const CHANNEL_WINDOW_SEC = 60;
const SUBAGENT_MIN_AGE_SEC = 300;

function text(value: unknown, fallback = ""): string {
  return typeof value === "string" && value.length > 0 ? value : fallback;
}

function finite(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function channelLabel(channelId: string): string {
  const labels: Record<string, string> = {
    feishu: "飞书",
    telegram: "Telegram",
    wecom: "企业微信",
  };
  return labels[channelId] ?? channelId;
}

export class FaultCollector {
  private readonly toolFailures = new Map<string, ToolFailureWindow>();
  private readonly channelFailures = new Map<string, ChannelFailureWindow>();
  private readonly subagents = new Map<string, SubagentRecord>();
  private readonly channels = new Map<string, boolean>();
  private readonly now: () => number;

  constructor(now: () => number = () => Date.now()) {
    this.now = now;
  }

  private candidate(
    kind: FaultKind,
    subject: string,
    reason: string,
    detail: string,
    severity: "warn" | "critical",
    occurrences: number,
    windowSec: number,
    attributes: Record<string, string | number>,
    evidence: string[],
  ): FaultCandidate {
    return {
      signature: {
        fingerprint: fingerprintFor(kind, subject, reason),
        kind,
        subject,
        detail,
      },
      severity,
      payload: {
        evidence,
        occurrences,
        window_sec: windowSec,
        attributes,
      },
    };
  }

  ingest(envelope: HookEnvelope): FaultCandidate[] {
    const { hook, data } = envelope;
    const now = this.now();
    const candidates: FaultCandidate[] = [];

    if (hook === "after_tool_call") {
      const error = text(data.error);
      if (error) {
        const tool = text(data.tool_name, "unknown-tool");
        const skill = text(data.skill, tool);
        const key = `${skill}:${tool}`;
        let window = this.toolFailures.get(key);
        if (!window || now - window.startedAt > TOOL_LOOP_WINDOW_SEC * 1000) {
          window = { count: 0, startedAt: now, emitted: false, lastError: error };
          this.toolFailures.set(key, window);
        }
        window.count += 1;
        window.lastError = error;
        if (window.count >= 5 && !window.emitted) {
          window.emitted = true;
          candidates.push(
            this.candidate(
              "skill_loop",
              skill,
              `${tool} failed`,
              `${tool} 工具连续失败`,
              "warn",
              window.count,
              Math.max(1, Math.round((now - window.startedAt) / 1000)),
              { skill, tool },
              [error],
            ),
          );
        }
      }
    }

    if (hook === "message_sent") {
      const channel = text(data.channel_id, "unknown-channel");
      if (data.success === false) {
        candidates.push(
          ...this.channelFailure(channel, text(data.error, "消息发送失败")),
        );
      } else if (data.success === true) {
        this.channels.set(channel, true);
      }
    }

    if (hook === "subagent_spawned") {
      const id = text(data.child_session_key, text(data.run_id, "unknown-subagent"));
      if (!this.subagents.has(id)) {
        this.subagents.set(id, {
          id,
          runId: text(data.run_id) || null,
          spawnedAt: now,
          tokens: 0,
          lastTokenAt: now,
          emitted: false,
        });
      }
    }

    if (hook === "subagent_ended") {
      this.subagents.delete(text(data.target_session_key));
    }

    if (hook === "llm_output") {
      const usage = (data.usage ?? {}) as Record<string, unknown>;
      const tokens = finite(usage.total) ||
        finite(usage.input) + finite(usage.output);
      const runId = text(data.run_id);
      const sessionId = text(data.session_id);
      for (const subagent of this.subagents.values()) {
        if (
          (subagent.runId && subagent.runId === runId) ||
          subagent.id === sessionId
        ) {
          subagent.tokens += tokens;
          subagent.lastTokenAt = now;
        }
      }
    }

    return candidates;
  }

  private channelFailure(
    channel: string,
    error: string,
  ): FaultCandidate[] {
    const now = this.now();
    this.channels.set(channel, false);
    let window = this.channelFailures.get(channel);
    if (!window || now - window.startedAt > CHANNEL_WINDOW_SEC * 1000) {
      window = { count: 0, startedAt: now, emitted: false, lastError: error };
      this.channelFailures.set(channel, window);
    }
    window.count += 1;
    window.lastError = error;
    if (window.emitted) return [];
    window.emitted = true;
    const reason = /401|token|auth|permission|expired/i.test(error)
      ? "token expired"
      : "channel unavailable";
    return [
      this.candidate(
        "channel",
        channel,
        reason,
        error,
        "warn",
        window.count,
        Math.max(1, Math.round((now - window.startedAt) / 1000)),
        { channel: channelLabel(channel) },
        [error],
      ),
    ];
  }

  ingestChannelProbe(channel: string, error: string): FaultCandidate[] {
    return this.channelFailure(channel, error);
  }

  markChannelHealthy(channel: string): void {
    this.channels.set(channel, true);
  }

  tick(): FaultCandidate[] {
    const now = this.now();
    const candidates: FaultCandidate[] = [];

    for (const subagent of this.subagents.values()) {
      const ageSec = Math.floor((now - subagent.spawnedAt) / 1000);
      const tokenWindowSec = Math.floor((now - subagent.lastTokenAt) / 1000);
      if (
        ageSec >= SUBAGENT_MIN_AGE_SEC &&
        subagent.tokens > 0 &&
        tokenWindowSec < 300 &&
        !subagent.emitted
      ) {
        subagent.emitted = true;
        candidates.push(
          this.candidate(
            "subagent",
            subagent.id,
            "idle tokens",
            "子任务长时间无产出但持续消耗 token",
            "critical",
            1,
            ageSec,
            {
              spawned_sec_ago: ageSec,
              tokens_since_spawn: subagent.tokens,
            },
            [
              `子任务已运行 ${ageSec} 秒无产出`,
              `期间消耗 ${subagent.tokens} tokens`,
            ],
          ),
        );
      }
    }

    for (const [key, window] of this.toolFailures) {
      if (now - window.startedAt > TOOL_LOOP_WINDOW_SEC * 1000) {
        this.toolFailures.delete(key);
      }
    }
    for (const [key, window] of this.channelFailures) {
      if (now - window.startedAt > CHANNEL_WINDOW_SEC * 1000) {
        this.channelFailures.delete(key);
      }
    }

    return candidates;
  }

  channelHealth(): ChannelHealth[] {
    return [...this.channels.entries()].map(([name, ok]) => ({ name, ok }));
  }
}
