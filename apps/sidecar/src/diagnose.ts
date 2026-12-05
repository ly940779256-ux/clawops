import {
  ACTION_FOR_KIND,
  isDiagnosisCard,
  templateCard,
  type CaseCoach,
  type CaseRecord,
  type DetectionRule,
  type DiagnosisCard,
  type DiagnosisConfidence,
  type DiagnosisEngine,
  type DiagnosisEvidence,
  type DiagnosisRisk,
  type FaultSignature,
  type ModelUsage,
} from "@clawops/contract";
import { createPiDiagnosisAgent } from "./agent.ts";
import type { SidecarConfig } from "./config.ts";
import { estimatedCostUsd } from "./pricing.ts";

const REQUEST_TIMEOUT_MS = 2_000;
const PI_DIAGNOSIS_TIMEOUT_MS = 20_000;

const RISK_RANK: Record<DiagnosisRisk, number> = {
  low: 0,
  medium: 1,
  high: 2,
};

export interface DiagnosisOutcome {
  card: DiagnosisCard;
  engine: DiagnosisEngine;
  evidence: DiagnosisEvidence;
  elapsed_ms: number;
  model: ModelUsage | null;
}

interface SimilarResponse {
  coach?: CaseCoach;
  rule?: DetectionRule | null;
  cases?: CaseRecord[];
}

interface AssistantResult {
  text: string;
  usage: ModelUsage;
}

async function fetchSimilar(
  config: SidecarConfig,
  fingerprint: string,
): Promise<SimilarResponse | null> {
  try {
    const query = new URLSearchParams({
      instance_id: config.instanceId,
      fingerprint,
    });
    const response = await fetch(
      `${config.cloudUrl}/api/cases/similar?${query.toString()}`,
      {
        headers: config.instanceToken
          ? { authorization: `Bearer ${config.instanceToken}` }
          : {},
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
    );
    if (!response.ok) return null;
    return (await response.json()) as SimilarResponse;
  } catch {
    return null;
  }
}

function confidenceFor(coach: CaseCoach | undefined): DiagnosisConfidence {
  if (!coach || coach.sample_size === 0) return "low";
  const rate = coach.success_rate ?? 0;
  if (coach.sample_size >= 5 && rate >= 0.8) return "high";
  if (coach.sample_size >= 2) return "medium";
  return "low";
}

function assistantContent(message: unknown): string | null {
  if (!message || typeof message !== "object") return null;
  const candidate = message as { role?: string; content?: unknown };
  if (candidate.role !== "assistant" || !Array.isArray(candidate.content)) {
    return null;
  }
  const text = candidate.content
    .filter(
      (part): part is { type: "text"; text: string } =>
        Boolean(part) &&
        typeof part === "object" &&
        (part as { type?: string }).type === "text" &&
        typeof (part as { text?: unknown }).text === "string",
    )
    .map((part) => part.text)
    .join("");
  return text.length > 0 ? text : null;
}

function parseCardText(
  text: string,
  signature: FaultSignature,
  template: DiagnosisCard,
): DiagnosisCard | null {
  const trimmed = text
    .trim()
    .replace(/^```(?:json)?/i, "")
    .replace(/```$/, "")
    .trim();
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start < 0 || end <= start) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!isDiagnosisCard(parsed)) return null;
  if (parsed.action !== ACTION_FOR_KIND[signature.kind]) return null;

  return {
    ...parsed,
    risk:
      RISK_RANK[parsed.risk] >= RISK_RANK[template.risk]
        ? parsed.risk
        : template.risk,
    action: template.action,
    action_params: template.action_params,
  };
}

function usageOf(message: unknown): ModelUsage {
  if (!message || typeof message !== "object") {
    return {
      model: "unknown",
      input_tokens: 0,
      output_tokens: 0,
      estimated_cost_usd: 0,
    };
  }
  const candidate = message as {
    model?: string;
    usage?: {
      input?: number;
      output?: number;
      cost?: { total?: number };
    };
  };
  const model = candidate.model ?? "unknown";
  const input = Number(candidate.usage?.input ?? 0);
  const output = Number(candidate.usage?.output ?? 0);
  const total = Number(candidate.usage?.cost?.total ?? 0);
  return {
    model,
    input_tokens: input,
    output_tokens: output,
    estimated_cost_usd:
      total > 0 ? total : estimatedCostUsd(model, input, output),
  };
}

async function diagnoseWithPi(
  config: SidecarConfig,
  signature: FaultSignature,
  evidence: DiagnosisEvidence,
  similar: SimilarResponse | null,
): Promise<DiagnosisOutcome | null> {
  if (config.modelProvider === "deepseek" && !process.env.DEEPSEEK_API_KEY) {
    return null;
  }

  let agent;
  try {
    agent = createPiDiagnosisAgent(config);
  } catch (error) {
    console.warn("[clawops] Pi agent unavailable; using template diagnosis", error);
    return null;
  }

  const template = templateCard(signature);
  const prompt = JSON.stringify({
    signature,
    allowed_action: template.action,
    action_params: template.action_params,
    evidence,
    coach: similar?.coach ?? null,
    matched_rule: similar?.rule ?? null,
    recent_cases: (similar?.cases ?? []).slice(0, 5).map((entry) => ({
      card_title: entry.card_title,
      action: entry.action,
      engine: entry.engine,
      outcome: entry.outcome,
    })),
  });

  const started = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        agent.abort();
        reject(new Error("Pi diagnosis timed out"));
      }, PI_DIAGNOSIS_TIMEOUT_MS);
    });
    await Promise.race([agent.prompt(prompt), timeout]);
  } catch (error) {
    console.warn("[clawops] Pi diagnosis failed; using template", error);
    agent.abort();
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }

  const messages = agent.state.messages;
  const lastAssistant = [...messages]
    .reverse()
    .find((message) => (message as { role?: string }).role === "assistant");
  const text = assistantContent(lastAssistant);
  if (!text) return null;
  const card = parseCardText(text, signature, template);
  if (!card) {
    console.warn("[clawops] Pi returned an invalid diagnosis card; using template");
    return null;
  }

  return {
    card,
    engine: "agent",
    evidence,
    elapsed_ms: Date.now() - started,
    model: usageOf(lastAssistant),
  };
}

export async function diagnose(
  config: SidecarConfig,
  signature: FaultSignature,
): Promise<DiagnosisOutcome> {
  const started = Date.now();
  const similar = await fetchSimilar(config, signature.fingerprint);
  const coach = similar?.coach;
  const evidence: DiagnosisEvidence = {
    sample_size: coach?.sample_size ?? 0,
    success_rate: coach?.success_rate ?? null,
    case_ids: coach?.case_ids ?? [],
    matched_rule_id: similar?.rule?.rule_id ?? null,
    confidence: confidenceFor(coach),
  };

  if (ACTION_FOR_KIND[signature.kind] === "notify_only") {
    return {
      card: templateCard(signature),
      engine: "template",
      evidence,
      elapsed_ms: Date.now() - started,
      model: null,
    };
  }

  const agentOutcome = await diagnoseWithPi(config, signature, evidence, similar);
  if (agentOutcome) return agentOutcome;

  return {
    card: templateCard(signature),
    engine: evidence.sample_size > 0 ? "retrieval" : "template",
    evidence,
    elapsed_ms: Date.now() - started,
    model: null,
  };
}

export const diagnosisInternals = { parseCardText, assistantContent, usageOf };
