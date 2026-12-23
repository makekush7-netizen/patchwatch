import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import type { Finding, FixResult } from "../../types/findings.js";
import { runTirion } from "../../integrations/tirion.js";
const run = promisify(execFile);
export interface FixOptions {
  repo: string;
  worktree: string;
  branch: string;
  allowedFiles: string[];
  approved: boolean;
  testCommand: { executable: string; args: string[] };
  // Must analyze this exact commit and return a verified gate result.
  verifyCommit: (workspace: string, commit: string) => Promise<{ passed: boolean; analysisId: string }>;
  // Explicit integration hook for pushing the branch and opening its PR.
  publish: (workspace: string, branch: string, commit: string) => Promise<string>;
}
async function git(cwd: string, args: string[]) {
  return (await run("git", args, { cwd, timeout: 60000, maxBuffer: 5 * 1024 * 1024 })).stdout.trim();
}
async function changedFiles(cwd: string) {
  const tracked = (await run("git", ["diff", "--name-only", "--no-renames", "-z", "HEAD"], { cwd })).stdout;
  const untracked = (await run("git", ["ls-files", "--others", "--exclude-standard", "-z"], { cwd })).stdout;
  return [...new Set((tracked + untracked).split("\0").filter(Boolean))];
}
export async function fixFinding(finding: Finding, options: FixOptions): Promise<FixResult> {
  const result = (status: FixResult["status"], reason?: string): FixResult => ({ findingId: finding.id, status, reason });
  if (!options.approved || finding.severity !== "low" || finding.confidence < 0.9 ||
      !options.allowedFiles.includes(finding.file)) return result("human_review", "Finding lacks explicit approval or exceeds the risk policy.");
  const allowed = new Set(options.allowedFiles);
  if (options.allowedFiles.some(f => path.isAbsolute(f) || f.split(/[\\/]/).includes("..") || f.startsWith(".git")))
    return result("human_review", "Allowed paths must be repository relative.");
  try {
    await git(options.repo, ["check-ref-format", "--branch", options.branch]);
    if (options.branch === "main" || options.branch === "master") return result("human_review", "A separate fix branch is required.");
    await git(options.repo, ["worktree", "add", "-b", options.branch, path.resolve(options.worktree), "HEAD"]);
    const base = await git(options.worktree, ["rev-parse", "HEAD"]);
    await runTirion(path.resolve(options.worktree), [
      "Fix the approved finding in the listed files only.",
      "Finding: " + JSON.stringify({ id: finding.id, rule: finding.rule, evidence: finding.evidence, file: finding.file }),
      "Allowed files: " + JSON.stringify(options.allowedFiles),
      "Preserve behavior. Do not modify authentication, permissions, dependencies, or CI.",
      "Leave changes uncommitted for verification."
    ].join("\n"));
    if (await git(options.worktree, ["rev-parse", "HEAD"]) !== base ||
        await git(options.worktree, ["branch", "--show-current"]) !== options.branch)
      return result("human_review", "Worker changed the branch or committed changes.");
    const files = await changedFiles(options.worktree);
    if (!files.length || files.some(f => !allowed.has(f))) return result("human_review", "Empty diff or changes outside the allowed files. Inspect the worktree.");
    await run(options.testCommand.executable, options.testCommand.args, { cwd: options.worktree, timeout: 180000, maxBuffer: 5 * 1024 * 1024 });
    const afterTests = await changedFiles(options.worktree);
    if (afterTests.some(f => !allowed.has(f))) return result("human_review", "Tests changed files outside the allowed list.");
    await git(options.worktree, ["add", "--", ...afterTests]);
    await git(options.worktree, ["commit", "-m", "Fix finding " + finding.id]);
    const commit = await git(options.worktree, ["rev-parse", "HEAD"]);
    const committed = (await run("git", ["diff", "--name-only", "--no-renames", "-z", base, commit], { cwd: options.worktree })).stdout.split("\0").filter(Boolean);
    if (!committed.length || committed.some(f => !allowed.has(f)))
      return result("human_review", "Commit contains changes outside the allowed files.");
    const gate = await options.verifyCommit(options.worktree, commit);
    if (!gate.passed || !gate.analysisId) return result("failed", "Sonar quality gate did not pass for the proposed commit.");
    if (await git(options.worktree, ["rev-parse", "HEAD"]) !== commit || (await changedFiles(options.worktree)).length)
      return result("human_review", "Worktree changed during verification.");
    const prUrl = await options.publish(options.worktree, options.branch, commit);
    return { findingId: finding.id, status: "pr_opened", prUrl };
  } catch {
    return result("failed", "A worker, Git, test, analysis or publishing step failed. Inspect the worktree and local service logs.");
  }
}
