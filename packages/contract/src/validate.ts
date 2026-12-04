import {
  CONFIDENCES,
  ENGINES,
  isDiagnosisCard,
} from "./diagnosis.ts";
import {
  GUARDIAN_STAGES,
  type UplinkEvent,
} from "./events.ts";
import { REPAIR_ACTIONS } from "./tasks.ts";

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function validateModelUsage(value: unknown): string | null {
  if (!isRecord(value)) return "model must be an object or null";
  if (!isNonEmptyString(value.model)) return "model.model is required";
  for (const field of ["input_tokens", "output_tokens", "estimated_cost_usd"]) {
    if (!isFiniteNumber(value[field]) || Number(value[field]) < 0) {
      return `model.${field} must be a non-negative number`;
    }
  }
  return null;
}

function validateEvidence(value: unknown): string | null {
  if (!isRecord(value)) return "evidence must be an object";
  if (!isFiniteNumber(value.sample_size) || value.sample_size < 0) {
    return "evidence.sample_size must be non-negative";
  }
  if (
    value.success_rate !== null &&
    (!isFiniteNumber(value.success_rate) ||
      value.success_rate < 0 ||
      value.success_rate > 1)
  ) {
    return "evidence.success_rate must be null or between 0 and 1";
  }
  if (!isStringArray(value.case_ids)) return "evidence.case_ids must be strings";
  if (
    value.matched_rule_id !== null &&
    typeof value.matched_rule_id !== "string"
  ) {
    return "evidence.matched_rule_id must be a string or null";
  }
  if (!CONFIDENCES.includes(value.confidence as never)) {
    return "invalid evidence.confidence";
  }
  return null;
}

function validateVerification(value: unknown): string | null {
  if (!isRecord(value)) return "verification must be an object";
  if (typeof value.ok !== "boolean") return "verification.ok must be boolean";
  if (!Array.isArray(value.checks)) return "verification.checks must be an array";
  for (const check of value.checks) {
    if (!isRecord(check) || !isNonEmptyString(check.name)) {
      return "verification check name is required";
    }
    if (typeof check.ok !== "boolean") {
      return "verification check ok must be boolean";
    }
    if (check.detail !== undefined && typeof check.detail !== "string") {
      return "verification check detail must be a string";
    }
  }
  if (typeof value.gateway_ok !== "boolean") {
    return "verification.gateway_ok must be boolean";
  }
  if (!isFiniteNumber(value.elapsed_ms) || value.elapsed_ms < 0) {
    return "verification.elapsed_ms must be non-negative";
  }
  return null;
}

export function validateUplinkPayload(event: UplinkEvent): string | null {
  const payload = event.payload as unknown as Record<string, unknown>;
  if (event.type === "heartbeat") {
    if (typeof payload.gateway_ok !== "boolean") return "gateway_ok must be boolean";
    if (typeof payload.plugin_connected !== "boolean") {
      return "plugin_connected must be boolean";
    }
    if (!Array.isArray(payload.channels)) return "channels must be an array";
    for (const channel of payload.channels) {
      if (!isRecord(channel) || !isNonEmptyString(channel.name)) {
        return "channel name is required";
      }
      if (typeof channel.ok !== "boolean") return "channel.ok must be boolean";
    }
    if (!isFiniteNumber(payload.active_sessions) || payload.active_sessions < 0) {
      return "active_sessions must be non-negative";
    }
    if (!isRecord(payload.sidecar)) return "sidecar must be an object";
    for (const field of ["pid", "uptime_sec", "restarts", "outbox_depth"]) {
      if (
        !isFiniteNumber(payload.sidecar[field]) ||
        Number(payload.sidecar[field]) < 0
      ) {
        return `sidecar.${field} must be non-negative`;
      }
    }
    if (!isNonEmptyString(payload.sidecar.version)) {
      return "sidecar.version is required";
    }
    if (
      payload.sidecar.last_fault_ts !== null &&
      !isFiniteNumber(payload.sidecar.last_fault_ts)
    ) {
      return "sidecar.last_fault_ts must be a number or null";
    }
    return null;
  }

  if (event.type === "fault") {
    if (!isStringArray(payload.evidence)) return "fault.evidence must be strings";
    if (!isFiniteNumber(payload.occurrences) || payload.occurrences < 0) {
      return "fault.occurrences must be non-negative";
    }
    if (!isFiniteNumber(payload.window_sec) || payload.window_sec <= 0) {
      return "fault.window_sec must be positive";
    }
    if (!isRecord(payload.attributes)) return "fault.attributes must be an object";
    if (
      Object.values(payload.attributes).some(
        (value) => typeof value !== "string" && !isFiniteNumber(value),
      )
    ) {
      return "fault.attributes values must be strings or numbers";
    }
    return null;
  }

  if (event.type === "recovery") {
    if (!isNonEmptyString(payload.fingerprint)) return "recovery.fingerprint is required";
    if (typeof payload.detail !== "string") return "recovery.detail must be a string";
    if (!isRecord(payload.attributes)) return "recovery.attributes must be an object";
    if (
      Object.values(payload.attributes).some(
        (value) => typeof value !== "string" && !isFiniteNumber(value),
      )
    ) {
      return "recovery.attributes values must be strings or numbers";
    }
    return null;
  }

  if (event.type === "diag_result") {
    if (!isNonEmptyString(payload.task_id)) return "diag_result.task_id is required";
    if (!isDiagnosisCard(payload.card)) return "diag_result.card is invalid";
    if (!ENGINES.includes(payload.engine as never)) return "invalid diagnosis engine";
    const evidenceError = validateEvidence(payload.evidence);
    if (evidenceError) return evidenceError;
    if (!isFiniteNumber(payload.elapsed_ms) || payload.elapsed_ms < 0) {
      return "diag_result.elapsed_ms must be non-negative";
    }
    if (payload.model !== null) return validateModelUsage(payload.model);
    return null;
  }

  if (event.type === "repair_result") {
    if (!isNonEmptyString(payload.task_id)) return "repair_result.task_id is required";
    if (!REPAIR_ACTIONS.includes(payload.action as never)) {
      return "invalid repair action";
    }
    if (typeof payload.ok !== "boolean") return "repair_result.ok must be boolean";
    if (typeof payload.detail !== "string") {
      return "repair_result.detail must be a string";
    }
    const verificationError = validateVerification(payload.verification);
    if (verificationError) return verificationError;
    if (!isFiniteNumber(payload.elapsed_ms) || payload.elapsed_ms < 0) {
      return "repair_result.elapsed_ms must be non-negative";
    }
    return null;
  }

  if (event.type === "guardian") {
    if (!GUARDIAN_STAGES.includes(payload.stage as never)) {
      return "invalid guardian stage";
    }
    if (typeof payload.detail !== "string") return "guardian.detail must be a string";
    if (!isRecord(payload.attributes)) return "guardian.attributes must be an object";
    return null;
  }

  return validateModelUsage(payload);
}
