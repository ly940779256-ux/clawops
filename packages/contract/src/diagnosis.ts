import type { RepairAction } from "./tasks.ts";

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
