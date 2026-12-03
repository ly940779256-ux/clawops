export type EventType =
  | "heartbeat"
  | "channel_error"
  | "startup_failure"
  | "tool_loop"
  | "subagent_stuck"
  | "diag_result"
  | "repair_result"
  | "usage";

export type Severity = "info" | "warn" | "critical";

export interface UplinkEvent {
  instance_id: string;
  type: EventType;
  ts: number;
  severity: Severity;
  payload: Record<string, unknown>;
}

export interface HeartbeatPayload {
  channels: { name: string; ok: boolean }[];
  active_sessions: number;
  gateway_ok: boolean;
}

export interface ChannelErrorPayload {
  channel: string;
  reason: string;
}

export interface StartupFailurePayload {
  doctor_output: string;
  config_path: string;
}

export interface ToolLoopPayload {
  skill: string;
  tool: string;
  fail_count: number;
  window_sec: number;
}

export interface SubagentStuckPayload {
  subagent_id: string;
  spawned_sec_ago: number;
  tokens_since_spawn: number;
}

export interface UsagePayload {
  model: string;
  input_tokens: number;
  output_tokens: number;
  estimated_cost_usd: number;
}
