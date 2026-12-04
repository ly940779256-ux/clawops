import {
  templateCard,
  type CaseCoach,
  type DetectionRule,
  type DiagnosisCard,
  type DiagnosisConfidence,
  type DiagnosisEngine,
  type DiagnosisEvidence,
  type FaultSignature,
  type ModelUsage,
} from "@clawops/contract";
import type { SidecarConfig } from "./config.ts";

const REQUEST_TIMEOUT_MS = 2_000;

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
}

async function fetchSimilar(
  config: SidecarConfig,
  fingerprint: string,
): Promise<SimilarResponse | null> {
  try {
    const response = await fetch(
      `${config.cloudUrl}/api/cases/similar?fingerprint=${encodeURIComponent(fingerprint)}`,
      { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) },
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

  return {
    card: templateCard(signature),
    engine: evidence.sample_size > 0 ? "retrieval" : "template",
    evidence,
    elapsed_ms: Date.now() - started,
    // TODO(T05): run the local diagnosis agent with the user's own model key
    // and fill in real usage. The template card stays as the silent fallback.
    model: null,
  };
}
