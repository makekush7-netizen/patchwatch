import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import ts from "typescript";
import { existsSync } from "node:fs";
import path from "node:path";
import type { Finding } from "../../types/findings.js";
import { getSonarIssues, type SonarConfig } from "../../integrations/sonar.js";
const run = promisify(execFile);
export async function scanBugs(root: string, options: {
  testCommand?: { executable: string; args: string[] };
  sonar?: { config: SonarConfig; projectKey: string };
} = {}): Promise<Finding[]> {
  const findings: Finding[] = [];
  const configPath = path.join(path.resolve(root), "tsconfig.json");
  if (existsSync(configPath)) {
    const config = ts.readConfigFile(configPath, ts.sys.readFile);
    if (config.error) throw new Error("Could not read target tsconfig.json");
    const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, path.dirname(configPath));
    if (parsed.errors.length) throw new Error("Invalid target TypeScript configuration");
    const program = ts.createProgram(parsed.fileNames, { ...parsed.options, noEmit: true });
    for (const diagnostic of ts.getPreEmitDiagnostics(program)) {
      if (diagnostic.category !== ts.DiagnosticCategory.Error || !diagnostic.file) continue;
      const file = path.relative(root, diagnostic.file.fileName).split(path.sep).join("/");
      if (file.startsWith("../") || file.includes("node_modules/")) continue;
      const line = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line + 1;
      const rule = "typescript/" + diagnostic.code;
      const id = createHash("sha256").update(JSON.stringify([file, line, rule])).digest("hex").slice(0, 16);
      findings.push({ id, type: "bug", rule, title: "TypeScript diagnostic " + diagnostic.code,
        file, line, severity: "medium", confidence: 0.9,
        evidence: "TypeScript reported an error at this location.",
        recommendation: "Run the target's TypeScript check and inspect the diagnostic." });
    }
  }
  if (options.testCommand) {
    try {
      await run(options.testCommand.executable, options.testCommand.args, { cwd: root, timeout: 120000, maxBuffer: 5 * 1024 * 1024 });
    } catch {
      findings.push({
        id: "test-failure", type: "bug", rule: "test-command-failed", title: "Test command failed",
        file: ".", line: 1, severity: "medium", confidence: 0.7,
        evidence: "Configured test command failed or timed out. Inspect its output locally.",
        recommendation: "Reproduce the failure and inspect the test output."
      });
    }
  }
  if (options.sonar) {
    const issues = await getSonarIssues(options.sonar.config, options.sonar.projectKey);
    for (const issue of issues.filter(i => i.type === "BUG")) {
      findings.push({
        id: createHash("sha256").update(String(issue.key)).digest("hex").slice(0, 16),
        type: "bug", rule: String(issue.rule), title: "SonarQube bug finding",
        file: String(issue.component ?? "").split(":").slice(1).join(":") || ".",
        line: Number(issue.line ?? 1), severity: "medium", confidence: 0.8,
        evidence: "SonarQube issue " + String(issue.key), recommendation: "Review the SonarQube issue and reproduce it."
      });
    }
  }
  return findings;
}
