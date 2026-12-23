import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { writeReviewReport } from "../dist/index.js";

test("report escapes finding text and records pending Sonar", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "nightshift-report-"));
  try {
    await writeReviewReport(dir, {
      target: "fixture", generatedAt: "2026-12-18T00:00:00Z", tests: "failed", sonar: "pending",
      findings: [{ id: "a", type: "security", rule: "test", title: "<script>test</script>",
        file: "src/a.ts", line: 1, severity: "high", confidence: 0.7,
        evidence: "A & B", recommendation: "Review" }]
    });
    const html = await readFile(path.join(dir, "report.html"), "utf8");
    assert.ok(html.includes("&lt;script&gt;test&lt;/script&gt;"));
    assert.ok(html.includes("A &amp; B"));
    assert.ok(html.includes("SonarQube: pending"));
  } finally { await rm(dir, { recursive: true, force: true }); }
});
