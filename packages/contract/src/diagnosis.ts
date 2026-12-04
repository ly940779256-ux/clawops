import type { RepairAction } from "./tasks.ts";
import { REPAIR_ACTIONS } from "./tasks.ts";

export type DiagnosisRisk = "low" | "medium" | "high";

export type DiagnosisEngine = "agent" | "retrieval" | "template";

export type DiagnosisConfidence = "high" | "medium" | "low";

export interface DiagnosisCard {
  title: string;
  reason: string;
  impact: string;
  suggestion: string;
  risk: DiagnosisRisk;
  action: RepairAction;
  action_params: Record<string, unknown>;
}

export interface ModelUsage {
  model: string;
  input_tokens: number;
  output_tokens: number;
  estimated_cost_usd: number;
}

export interface DiagnosisEvidence {
  sample_size: number;
  success_rate: number | null;
  case_ids: string[];
  matched_rule_id: string | null;
  confidence: DiagnosisConfidence;
}

export const RISKS: readonly DiagnosisRisk[] = ["low", "medium", "high"];

export const CONFIDENCES: readonly DiagnosisConfidence[] = [
  "high",
  "medium",
  "low",
];

export const ENGINES: readonly DiagnosisEngine[] = [
  "agent",
  "retrieval",
  "template",
];

export function isDiagnosisCard(value: unknown): value is DiagnosisCard {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const card = value as Partial<DiagnosisCard>;
  return (
    typeof card.title === "string" &&
    card.title.length > 0 &&
    typeof card.reason === "string" &&
    card.reason.length > 0 &&
    typeof card.impact === "string" &&
    card.impact.length > 0 &&
    typeof card.suggestion === "string" &&
    card.suggestion.length > 0 &&
    RISKS.includes(card.risk as DiagnosisRisk) &&
    REPAIR_ACTIONS.includes(card.action as RepairAction) &&
    Boolean(card.action_params) &&
    typeof card.action_params === "object" &&
    !Array.isArray(card.action_params)
  );
}
