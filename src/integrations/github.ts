import { execFile } from "node:child_process";
import { promisify } from "node:util";
const run = promisify(execFile);
export async function publishPullRequest(workspace: string, branch: string, commit: string, base: string, findingId: string) {
  const head = (await run("git", ["rev-parse", "HEAD"], { cwd: workspace })).stdout.trim();
  const current = (await run("git", ["branch", "--show-current"], { cwd: workspace })).stdout.trim();
  if (head !== commit || current !== branch || branch === base || branch === "main" || branch === "master")
    throw new Error("Unexpected branch or commit");
  await run("git", ["push", "-u", "origin", branch], { cwd: workspace, timeout: 120000 });
  return await openPullRequest(workspace, branch, base, "Fix finding " + findingId,
    "Tests and SonarQube quality gate passed for commit " + commit + ". Human review required.");
}
export async function openPullRequest(workspace: string, branch: string, base: string, title: string, body: string) {
  const { stdout } = await run("gh", [
    "pr", "create", "--base", base, "--head", branch, "--title", title, "--body", body
  ], { cwd: workspace, timeout: 60000 });
  return stdout.trim();
}
