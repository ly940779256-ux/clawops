import type { DiagnosisEngine } from "./diagnosis.ts";
import type { FaultKind, FaultSignature } from "./events.ts";
import type { RepairAction } from "./tasks.ts";

export type CaseOutcome = "succeeded" | "failed";

export interface CaseRecord {
  case_id: string;
  signature: FaultSignature;
  instance_id: string;
  task_id: string;
  card_title: string;
  action: RepairAction;
  action_params: Record<string, unknown>;
  engine: DiagnosisEngine;
  outcome: CaseOutcome;
  verification_ok: boolean;
  elapsed_ms: number;
  created_ts: number;
}

export interface CaseCoach {
  fingerprint: string;
  sample_size: number;
  success_rate: number | null;
  best_action: RepairAction | null;
  case_ids: string[];
  updated_ts: number;
}

export type RuleStage = "draft" | "shadow" | "active" | "retired";

export const RULE_STAGES: readonly RuleStage[] = [
  "draft",
  "shadow",
  "active",
  "retired",
];

export interface DetectionRule {
  rule_id: string;
  kind: FaultKind;
  fingerprint: string | null;
  action: RepairAction;
  stage: RuleStage;
  sample_size: number;
  success_rate: number | null;
  created_ts: number;
  promoted_ts: number | null;
  note: string;
}

export const RULE_PROMOTION = {
  draft_sample: 3,
  active_sample: 5,
  min_success_rate: 0.9,
} as const;
