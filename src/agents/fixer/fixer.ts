import { execFile } from "node:child_process";
import { lstat, readFile } from "node:fs/promises";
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
  expectedBase?: string;
  requireFailingNodeTest?: boolean;
  worker?: typeof runTirion;
  onStage?: (stage: string, details?: Record<string, unknown>) => Promise<void>;
  // Must analyze this exact commit and return a verified gate result.
  verifyCommit: (workspace: string, commit: string) => Promise<{ passed: boolean; analysisId: string }>;
  // Explicit integration hook for pushing the branch and opening its PR.
  publish?: (workspace: string, branch: string, commit: string) => Promise<string>;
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
    const revision = await git(options.repo, ["rev-parse", "HEAD"]);
    if (options.expectedBase && revision !== options.expectedBase)
      return result("human_review", "Repository HEAD differs from the approved commit.");
    await git(options.repo, ["worktree", "add", "-b", options.branch, path.resolve(options.worktree), revision]);
    const base = await git(options.worktree, ["rev-parse", "HEAD"]);
    await options.onStage?.("worktree_ready", { commit: base });
    const testOptions = {
      cwd: options.worktree, timeout: 180000, maxBuffer: 5 * 1024 * 1024,
      env: options.requireFailingNodeTest ? {
        PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
        TEMP: process.env.TEMP, TMP: process.env.TMP, CI: "true",
      } : process.env,
    };
    if (options.requireFailingNodeTest) {
      try {
        await run(options.testCommand.executable, options.testCommand.args, testOptions);
        return result("human_review", "The original test already passes.");
      } catch (error) {
        const failure = error as { code?: unknown; stdout?: unknown };
        const output = String(failure.stdout);
        if (failure.code !== 1 || !/^not ok \d+ /m.test(output) || !/\bERR_ASSERTION\b/.test(output)) {
          return result("failed", "The original test did not produce an expected test failure.");
        }
      }
      if ((await changedFiles(options.worktree)).length)
        return result("human_review", "The baseline test changed the worktree.");
      await options.onStage?.("baseline_test_failed_as_expected");
    }
    await options.onStage?.("repair_started", { worker: options.worker ? "injected" : "tirion" });
    await (options.worker ?? runTirion)(path.resolve(options.worktree), [
      "Fix the approved finding in the listed files only.",
      "Finding: " + JSON.stringify({ id: finding.id, rule: finding.rule, evidence: finding.evidence, file: finding.file }),
      "Allowed files: " + JSON.stringify(options.allowedFiles),
      "Preserve behavior. Do not modify authentication, permissions, dependencies, or CI.",
      "Use only file reading and editing tools. Do not run shell commands or tests. The workflow runs the original test after you finish.",
      "Leave changes uncommitted for verification."
    ].join("\n"));
    if (await git(options.worktree, ["rev-parse", "HEAD"]) !== base ||
        await git(options.worktree, ["branch", "--show-current"]) !== options.branch)
      return result("human_review", "Worker changed the branch or committed changes.");
    const files = await changedFiles(options.worktree);
    if (!files.length || files.some(f => !allowed.has(f))) return result("human_review", "Empty diff or changes outside the allowed files. Inspect the worktree.");
    const candidateFile = path.join(options.worktree, finding.file);
    const beforeTest = options.requireFailingNodeTest
      ? await lstat(candidateFile).then(info => info.isFile() ? readFile(candidateFile) : undefined)
      : undefined;
    if (options.requireFailingNodeTest && !beforeTest)
      return result("human_review", "The proposed repair must be a regular file.");
    await options.onStage?.("repair_created", { files });
    await run(options.testCommand.executable, options.testCommand.args, testOptions);
    if (beforeTest && (!(await lstat(candidateFile)).isFile() || !(await readFile(candidateFile)).equals(beforeTest)))
      return result("human_review", "The original test changed the proposed patch.");
    await options.onStage?.("original_test_passed");
    const afterTests = await changedFiles(options.worktree);
    if (afterTests.some(f => !allowed.has(f))) return result("human_review", "Tests changed files outside the allowed list.");
    await git(options.worktree, ["add", "--", ...afterTests]);
    await git(options.worktree, ["commit", "-m", "Fix finding " + finding.id]);
    const commit = await git(options.worktree, ["rev-parse", "HEAD"]);
    const committed = (await run("git", ["diff", "--name-only", "--no-renames", "-z", base, commit], { cwd: options.worktree })).stdout.split("\0").filter(Boolean);
    if (!committed.length || committed.some(f => !allowed.has(f)))
      return result("human_review", "Commit contains changes outside the allowed files.");
    await options.onStage?.("sonar_started", { commit });
    const gate = await options.verifyCommit(options.worktree, commit);
    await options.onStage?.("sonar_returned", { commit, analysisId: gate.analysisId, passed: gate.passed });
    if (!gate.analysisId) return { ...result("pending_gate", "Sonar has not analyzed this candidate commit."), commit };
    if (!gate.passed) return { ...result("failed", "Sonar quality gate did not pass for the proposed commit."), commit, analysisId: gate.analysisId };
    if (await git(options.worktree, ["rev-parse", "HEAD"]) !== commit || (await changedFiles(options.worktree)).length)
      return result("human_review", "Worktree changed during verification.");
    if (!options.publish) return { findingId: finding.id, status: "verified", commit, analysisId: gate.analysisId };
    const prUrl = await options.publish(options.worktree, options.branch, commit);
    return { findingId: finding.id, status: "pr_opened", prUrl };
  } catch {
    return result("failed", "A worker, Git, test, analysis or publishing step failed. Inspect the worktree and local service logs.");
  }
}
