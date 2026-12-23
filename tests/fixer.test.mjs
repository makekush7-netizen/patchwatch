import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, chmod, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fixFinding, waitForGate } from "../dist/index.js";
const run = promisify(execFile);

test("gate lookup uses the analysis ID from the completed task", async () => {
  const original = globalThis.fetch;
  const urls = [];
  globalThis.fetch = async url => {
    urls.push(String(url));
    return new Response(JSON.stringify(urls.length === 1
      ? { task: { status: "SUCCESS", analysisId: "analysis-123" } }
      : { projectStatus: { status: "ERROR" } }), { status: 200 });
  };
  try {
    const result = await waitForGate({ host: "https://sonarcloud.io", token: "test" }, "task-123");
    assert.equal(result.passed, false);
    assert.match(urls[1], /analysisId=analysis-123/);
  } finally { globalThis.fetch = original; }
});

test("failed gate blocks publication in a local worktree", { skip: process.platform === "win32" }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "nightshift-test-"));
  const repo = path.join(dir, "repo");
  const originalPath = process.env.PATH;
  try {
    await mkdir(repo);
    const git = args => run("git", args, { cwd: repo });
    await git(["init", "-b", "main"]);
    await git(["config", "user.name", "Local Test"]);
    await git(["config", "user.email", "test@example.invalid"]);
    await writeFile(path.join(repo, "a.js"), "export const value = 1;\n");
    await git(["add", "a.js"]);
    await git(["commit", "-m", "Fixture"]);
    const worker = path.join(dir, "tirion");
    await writeFile(worker, "#!/bin/sh\nprintf 'export const value = 2;\\n' > \"$2/a.js\"\nprintf '{\"outcome\":\"completed\"}'\n");
    await chmod(worker, 0o755);
    process.env.PATH = dir + path.delimiter + originalPath;
    let published = false;
    const result = await fixFinding({
      id: "fixture", type: "security", rule: "fixture", title: "Fixture", file: "a.js",
      line: 1, severity: "low", confidence: 0.95, evidence: "Fixture", recommendation: "Review"
    }, {
      repo, worktree: path.join(dir, "fix"), branch: "fix/fixture", allowedFiles: ["a.js"],
      approved: true, testCommand: { executable: process.execPath, args: ["-e", ""] },
      verifyCommit: async () => ({ passed: false, analysisId: "test-analysis" }),
      publish: async () => { published = true; return "unexpected"; }
    });
    assert.equal(result.status, "failed");
    assert.equal(published, false);
    assert.match(result.reason, /quality gate/);
  } finally {
    process.env.PATH = originalPath;
    await rm(dir, { recursive: true, force: true });
  }
});
