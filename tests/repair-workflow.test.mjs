import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { runRepair } from "../scripts/repair-workflow.mjs";

const exec = promisify(execFile);
for (const gatePasses of [true, false]) {
  test(`Omega verifies the original Node test and records a ${gatePasses ? "passing" : "failing"} gate`, async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "patchwatch-repair-test-"));
    const repo = path.join(directory, "repo");
    const output = path.join(directory, "run");
    try {
      await mkdir(repo);
      const git = async (cwd, ...args) => (await exec("git", args, { cwd })).stdout.trim();
      await git(repo, "init", "-b", "main");
      await git(repo, "config", "user.name", "Patchwatch Fixture");
      await git(repo, "config", "user.email", "fixture@example.invalid");
      await git(repo, "config", "commit.gpgsign", "false");
      await writeFile(path.join(repo, "value.mjs"), "export const value = 1;\n");
      await writeFile(path.join(repo, "value.test.mjs"), [
        'import test from "node:test";',
        'import assert from "node:assert/strict";',
        'import { value } from "./value.mjs";',
        'test("expected value", () => assert.equal(value, 2));',
      ].join("\n"));
      await git(repo, "add", ".");
      await git(repo, "commit", "-m", "Create fixture");
      const commit = await git(repo, "rev-parse", "HEAD");
      const manifest = { repo, commit, approved: true, testFile: "value.test.mjs",
        finding: { id: "fixture-value", type: "bug", severity: "low", confidence: 1,
          file: "value.mjs", rule: "incorrect-value", evidence: "The committed test expects 2." } };
      let workerCalls = 0;
      let gateCalls = 0;
      const dependencies = {
        async worker(cwd) {
          workerCalls += 1;
          await writeFile(path.join(cwd, "value.mjs"), "export const value = 2;\n");
        },
        async verifyCommit(cwd, revision) {
          gateCalls += 1;
          assert.equal(await git(cwd, "rev-parse", "HEAD"), revision);
          assert.notEqual(revision, commit);
          assert.equal(await git(cwd, "status", "--porcelain"), "");
          return { passed: gatePasses, analysisId: "mock-sonar-analysis" };
        },
      };
      const first = await runRepair(manifest, output, dependencies);
      assert.equal(first.status, "succeeded");
      assert.equal(first.output.status, gatePasses ? "verified" : "failed");
      const resumed = await runRepair(manifest, output, dependencies);
      assert.deepEqual(resumed.output, first.output);
      assert.equal(workerCalls, 1);
      assert.equal(gateCalls, 1);
      assert.equal(await git(repo, "rev-parse", "HEAD"), commit);
      const events = (await readFile(path.join(output, "repair.jsonl"), "utf8")).trim().split("\n").map(JSON.parse);
      assert.ok(events.some(event => event.stage === "baseline_test_failed_as_expected"));
      assert.ok(events.some(event => event.stage === "original_test_passed"));
      assert.ok(events.some(event => event.stage === "sonar_returned" && event.passed === gatePasses));
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
}
