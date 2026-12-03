import type { RepairAction } from "./tasks.ts";

export type DiagnosisRisk = "low" | "medium" | "high";

export interface DiagnosisCard {
  title: string;
  reason: string;
  impact: string;
  suggestion: string;
  risk: DiagnosisRisk;
  action: RepairAction;
  action_params: Record<string, unknown>;
}
