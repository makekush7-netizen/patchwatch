export type Severity = "critical" | "high" | "medium" | "low";
export type FindingType = "security" | "bug" | "performance";
export interface Finding {
  id: string;
  type: FindingType;
  rule: string;
  title: string;
  file: string;
  line: number;
  severity: Severity;
  confidence: number;
  evidence: string;
  recommendation: string;
}
export interface FixResult {
  findingId: string;
  status: "pr_opened" | "verified" | "pending_gate" | "failed" | "human_review";
  prUrl?: string;
  reason?: string;
  commit?: string;
  analysisId?: string;
}
