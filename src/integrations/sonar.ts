export interface SonarConfig { host: string; token: string }
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
const run = promisify(execFile);
export interface GateResult { analysisId: string; passed: boolean; status: string }
async function sonarGet(config: SonarConfig, endpoint: string, params: Record<string, string>) {
  const host = new URL(config.host);
  if (host.protocol !== "https:" || host.username || host.password) throw new Error("Sonar requires an HTTPS host");
  const url = new URL(endpoint, host.origin);
  url.search = new URLSearchParams(params).toString();
  const response = await fetch(url, {
    headers: { Authorization: "Bearer " + config.token },
    redirect: "error", signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error("Sonar API returned HTTP " + response.status);
  return await response.json() as Record<string, any>;
}
export async function waitForGate(config: SonarConfig, taskId: string, timeoutMs = 300000): Promise<GateResult> {
  if (!taskId) throw new Error("A scanner task ID is required");
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const { task } = await sonarGet(config, "/api/ce/task", { id: taskId });
    if (!task) throw new Error("Missing Sonar task");
    if (task.status === "FAILED" || task.status === "CANCELED") throw new Error("Sonar analysis " + task.status);
    if (task.status === "SUCCESS") {
      if (!task.analysisId) throw new Error("Missing analysis ID");
      const result = await sonarGet(config, "/api/qualitygates/project_status", { analysisId: task.analysisId });
      const status = String(result.projectStatus?.status ?? "UNKNOWN");
      return { analysisId: task.analysisId, passed: status === "OK", status };
    }
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  throw new Error("Sonar analysis timed out");
}
export async function getSonarIssues(config: SonarConfig, projectKey: string) {
  const result = await sonarGet(config, "/api/issues/search", { componentKeys: projectKey, ps: "100" });
  return Array.isArray(result.issues) ? result.issues as Array<Record<string, any>> : [];
}
export async function analyzeCommit(workspace: string, commit: string, config: SonarConfig & {
  organization: string; projectKey: string; sources?: string;
}) {
  const head = (await run("git", ["rev-parse", "HEAD"], { cwd: workspace })).stdout.trim();
  const dirty = (await run("git", ["status", "--porcelain"], { cwd: workspace })).stdout.trim();
  if (head !== commit || dirty) throw new Error("Analysis requires the exact clean commit");
  const branch = (await run("git", ["branch", "--show-current"], { cwd: workspace })).stdout.trim();
  if (!branch) throw new Error("A named branch is required");
  const dir = await mkdtemp(path.join(os.tmpdir(), "night-shift-sonar-"));
  try {
    const metadata = path.join(dir, "report-task.txt");
    await run("sonar-scanner", [
      "-Dsonar.host.url=" + config.host,
      "-Dsonar.organization=" + config.organization,
      "-Dsonar.projectKey=" + config.projectKey,
      "-Dsonar.sources=" + (config.sources ?? "src"),
      "-Dsonar.branch.name=" + branch,
      "-Dsonar.scm.revision=" + commit,
      "-Dsonar.scanner.metadataFilePath=" + metadata
    ], { cwd: workspace, env: { ...process.env, SONAR_TOKEN: config.token }, timeout: 300000, maxBuffer: 10 * 1024 * 1024 });
    const report = await readFile(metadata, "utf8");
    const taskId = report.match(/^ceTaskId=(.+)$/m)?.[1]?.trim();
    if (!taskId) throw new Error("Scanner did not return a task ID");
    return await waitForGate(config, taskId);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
