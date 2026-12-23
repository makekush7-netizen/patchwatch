import type { Finding, Severity } from "../../types/findings.js";
const weight: Record<Severity, number> = { critical: 4, high: 3, medium: 2, low: 1 };
export interface TriagePolicy {
  approvedIds?: ReadonlySet<string>;
  allowedRules?: ReadonlySet<string>;
}
export function triage(findings: Finding[], policy: TriagePolicy = {}) {
  const uniqueByKey = new Map<string, Finding>();
  for (const f of findings) {
    const key = JSON.stringify([f.type, f.rule, f.file, f.line]);
    const existing = uniqueByKey.get(key);
    if (!existing || weight[f.severity] * f.confidence > weight[existing.severity] * existing.confidence) {
      uniqueByKey.set(key, f);
    }
  }
  const unique = [...uniqueByKey.values()].sort((a, b) => weight[b.severity] * b.confidence - weight[a.severity] * a.confidence);
  const autoFix: Finding[] = [];
  const humanReview: Finding[] = [];
  for (const f of unique) {
    if (f.severity === "low" && f.confidence >= 0.9 &&
        policy.approvedIds?.has(f.id) && policy.allowedRules?.has(f.rule)) autoFix.push(f);
    else humanReview.push(f);
  }
  return { autoFix, humanReview, headlines: unique.slice(0, 5) };
}
