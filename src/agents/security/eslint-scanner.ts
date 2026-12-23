import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";
import type { Finding } from "../../types/findings.js";

const run = promisify(execFile);
const eslintCli = fileURLToPath(new URL("../../../node_modules/eslint/bin/eslint.js", import.meta.url));
const config = fileURLToPath(new URL("../../../eslint.config.mjs", import.meta.url));
interface Message { ruleId: string | null; message: string; line?: number; severity: number }
interface LintFile { filePath: string; messages: Message[] }

export async function scanSecurityEslint(projectPath: string): Promise<Finding[]> {
  const root = path.resolve(projectPath);
  let output: string;
  try {
    output = (await run(process.execPath, [
      eslintCli, "--no-config-lookup", "--config", config,
      "--format", "json", "--ext", ".js,.mjs,.cjs,.ts", "."
    ], { cwd: root, maxBuffer: 20 * 1024 * 1024, timeout: 120000 })).stdout;
  } catch (error) {
    const failure = error as Error & { code?: number | string; stdout?: string };
    if (failure.code !== 1 || !failure.stdout) throw new Error("ESLint scan failed: " + failure.message);
    output = failure.stdout;
  }
  const files = JSON.parse(output) as LintFile[];
  const findings: Finding[] = [];
  for (const file of files) for (const msg of file.messages) {
    if (!msg.ruleId?.startsWith("security/")) continue;
    const relative = path.relative(root, file.filePath).split(path.sep).join("/");
    const line = msg.line ?? 1;
    const id = createHash("sha256").update(JSON.stringify([relative, msg.ruleId, line, msg.message])).digest("hex").slice(0, 16);
    findings.push({
      id, type: "security", rule: msg.ruleId, title: msg.message,
      file: relative, line, severity: msg.severity === 2 ? "high" : "medium",
      confidence: 0.7, evidence: "ESLint rule " + msg.ruleId + " reported a pattern at this location.",
      recommendation: "Review the rule and surrounding code to determine whether a change is needed."
    });
  }
  return findings;
}
