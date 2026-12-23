import test from "node:test";
import assert from "node:assert/strict";
import { triage } from "../src/agents/triage/triage.ts";

test("a later low-confidence duplicate does not overwrite stronger evidence", () => {
  const confirmed = {
    id: "confirmed", type: "bug", rule: "wrong-value", title: "Wrong value",
    file: "src/value.ts", line: 4, severity: "medium", confidence: 0.95,
    evidence: "Reproduced by the original test", recommendation: "Review value",
  };
  const weak = { ...confirmed, id: "weak", severity: "low", confidence: 0.2, evidence: "Unverified pattern" };
  for (const findings of [[confirmed, weak], [weak, confirmed]]) {
    const result = triage(findings);
    assert.equal(result.humanReview.length, 1);
    assert.equal(result.humanReview[0].id, "confirmed");
  }
});