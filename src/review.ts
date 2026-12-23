import { realpath } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { scanSecurity } from "./agents/security/scanner.js";
import { scanBugs } from "./agents/bugs/scanner.js";
import { scanPerformance } from "./agents/performance/scanner.js";
import { triage } from "./agents/triage/triage.js";
import { writeReviewReport, type ReviewReport } from "./reporting/report.js";

const [target, ...args] = process.argv.slice(2);
if (!target || args.some(arg => arg !== "--fixture-tests")) {
  console.error("Usage: node dist/review.js <owned-project-directory> [--fixture-tests]");
  process.exitCode = 2;
} else {
  const root = await realpath(path.resolve(target));
  const fixtures = [
    ["inventory-app", "tests/pricing.test.mjs"],
    ["fulfillment-app", "tests/dispatch.test.mjs"]
  ];
  const fixtureRoot = fileURLToPath(new URL("../fixtures/", import.meta.url));
  let testFile: string | undefined;
  if (args.includes("--fixture-tests")) {
    for (const [name, file] of fixtures) {
      if (root === await realpath(path.join(fixtureRoot, name))) testFile = file;
    }
    if (!testFile) throw new Error("--fixture-tests is limited to the bundled sample apps");
  }
  const security = await scanSecurity(root);
  const bugs = await scanBugs(root, testFile ? {
    testCommand: { executable: process.execPath, args: ["--test", testFile] }
  } : {});
  const performance = await scanPerformance(root);
  const result = triage([...security, ...bugs, ...performance]);
  const report: ReviewReport = {
    target: path.basename(root), generatedAt: new Date().toISOString(),
    findings: [...result.autoFix, ...result.humanReview],
    tests: !testFile ? "not_run" : bugs.some(f => f.rule === "test-command-failed") ? "failed" : "passed",
    sonar: "pending"
  };
  const directory = path.resolve("runs", new Date().toISOString().replace(/[:.]/g, "-") +
    "-" + path.basename(root) + "-" + randomUUID().slice(0, 8));
  await writeReviewReport(directory, report);
  console.log(JSON.stringify({ directory, findings: report.findings.length, tests: report.tests, sonar: report.sonar }, null, 2));
}
