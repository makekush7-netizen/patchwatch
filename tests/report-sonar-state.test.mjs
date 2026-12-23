import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeReviewReport } from "../src/reporting/report.ts";

test("HTML shows the same Sonar outcome as the JSON report", async () => {
  const dir = await mkdtemp(join(tmpdir(), "patchwatch-report-"));
  try {
    for (const sonar of ["pending", "failed", "passed"]) {
      await writeReviewReport(dir, { target: "fixture", generatedAt: "2026-12-23T00:00:00Z", findings: [], tests: "passed", sonar });
      const html = await readFile(join(dir, "report.html"), "utf8");
      const json = JSON.parse(await readFile(join(dir, "report.json"), "utf8"));
      assert.equal(json.sonar, sonar);
      assert.ok(html.includes("SonarQube: " + sonar), "HTML must show the actual outcome");
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});