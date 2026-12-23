import test from "node:test";
import assert from "node:assert/strict";
import { triage, scanSecurity, scanBugs, scanPerformance, fixFinding } from "../dist/index.js";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const finding = {
  id: "a", type: "security", rule: "example", title: "Example",
  file: "src/a.js", line: 1, severity: "low", confidence: 0.95,
  evidence: "Example evidence", recommendation: "Review"
};
test("triage deduplicates and requires explicit approval and rule allowlist", () => {
  assert.equal(triage([finding, finding]).humanReview.length, 1);
  const result = triage([finding], { approvedIds: new Set(["a"]), allowedRules: new Set(["example"]) });
  assert.equal(result.autoFix.length, 1);
});
test("security scanner reports the owned fixture", async () => {
  const repo = await mkdtemp(path.join(tmpdir(), "patchwatch-security-"));
  try {
    await writeFile(path.join(repo, "sample.js"), "export const evaluate = input => eval(input);\n");
    const findings = await scanSecurity(repo);
    assert.ok(findings.some(f => f.rule === "security/dynamic-evaluation"));
    assert.equal((await scanSecurity("fixtures/demo")).length, 0);
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});
test("performance scanner accepts a directory", async () => {
  assert.deepEqual(await scanPerformance("fixtures/demo"), []);
});
test("bug and performance scanners detect local fixture issues", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "nightshift-scans-"));
  try {
    await writeFile(path.join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true }, include: ["*.ts"] }));
    await writeFile(path.join(dir, "example.ts"), "const value: number = 'text';\nfor (let i=0;i<3;i++) { for (let j=0;j<3;j++) {} }\n");
    assert.ok((await scanBugs(dir)).some(f => f.rule.startsWith("typescript/")));
    assert.ok((await scanPerformance(dir)).some(f => f.rule === "nested-loop"));
  } finally { await rm(dir, { recursive: true, force: true }); }
});
test("unapproved fixes stop before invoking external tools", async () => {
  const result = await fixFinding(finding, { approved: false, allowedFiles: ["src/a.js"] });
  assert.equal(result.status, "human_review");
});
