import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFile, mkdir, open, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { AgentWorkflowRunner, OmegaRuntime, ProviderRegistry, ToolRegistry,
  defineWorkflow, inputStep, outputStep, tool, toolStep } from "@future-agi/omega-core";
import { analyzeCommit, fixFinding } from "../dist/index.js";

const exec = promisify(execFile);
async function readJson(file) {
  try { return JSON.parse(await readFile(file, "utf8")); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
}
async function save(file, value) {
  const temp = file + ".tmp";
  await writeFile(temp, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  await rename(temp, file);
}
async function git(cwd, ...args) {
  return (await exec("git", args, { cwd, timeout: 15_000 })).stdout.trim();
}
const relativeFile = /^[\w.-]+(?:\/[\w.-]+)*$/;
function validFile(file) {
  return typeof file === "string" && relativeFile.test(file) &&
    file.split("/").every(part => !part.startsWith("."));
}

export async function runRepair(manifest, output, { worker, verifyCommit } = {}) {
  const { finding, commit, testFile, approved } = manifest;
  if (approved !== true || !/^[a-f0-9]{40}$/.test(commit ?? "") ||
      !finding || !/^[\w.-]{1,80}$/.test(finding.id ?? "") ||
      !["bug", "performance"].includes(finding.type) ||
      finding.severity !== "low" || !Number.isFinite(finding.confidence) ||
      finding.confidence < 0.9 || finding.confidence > 1 ||
      !validFile(finding.file) || !validFile(testFile) || finding.file === testFile ||
      !/\.(?:[cm]?js|tsx?)$/.test(finding.file) ||
      !/\.test\.[cm]?js$/.test(testFile) ||
      typeof finding.rule !== "string" || typeof finding.evidence !== "string") {
    throw new Error("Supply an approved low-risk repair, frozen Git commit, one source file and a separate Node test.");
  }
  const repo = await realpath(manifest.repo);
  if (repo !== await realpath(await git(repo, "rev-parse", "--show-toplevel"))) {
    throw new Error("Manifest repo must be the checkout root.");
  }
  if (commit !== await git(repo, "rev-parse", "HEAD"))
    throw new Error("Checkout HEAD differs from the approved commit.");
  for (const file of [finding.file, testFile]) {
    const mode = (await git(repo, "ls-tree", commit, "--", file)).split(" ")[0];
    if (mode !== "100644" && mode !== "100755")
      throw new Error("The approved source file and test must be tracked regular files.");
  }

  output = path.resolve(output);
  const relation = path.relative(repo, output);
  if (!path.isAbsolute(relation) && relation.split(path.sep)[0] !== "..")
    throw new Error("Keep workflow logs and the proposed fix outside the source checkout.");
  await mkdir(output, { recursive: true, mode: 0o700 });
  const lockPath = path.join(output, ".active");
  const lock = await open(lockPath, "wx", 0o600);
  await lock.writeFile(String(process.pid));
  await lock.close();
  const blog = path.join(output, "repair.jsonl");
  const log = async (stage, details = {}) => appendFile(blog,
    JSON.stringify({ at: new Date().toISOString(), stage, ...details }) + "\n", "utf8");
  try {
    const input = { repo, commit, findingId: finding.id, testFile,
      approval: createHash("sha256").update(JSON.stringify(manifest)).digest("hex") };
    const checkpointPath = path.join(output, "checkpoint.json");
    const frozenPath = path.join(output, "input.json");
    const resultPath = path.join(output, "repair-result.json");
    const prior = await readJson(frozenPath);
    if (prior && JSON.stringify(prior) !== JSON.stringify(input))
      throw new Error("The original approval is required to resume this run.");
    if (!prior) await save(frozenPath, input);
    const checkpoint = await readJson(checkpointPath);
    const branch = "patchwatch/repair-" + createHash("sha256").update(output).digest("hex").slice(0, 20);
    const worktree = path.join(output, "candidate");
    const tools = new ToolRegistry();
    tools.register(tool({ name: "approved_repair", description: "Verify one approved repair for review",
      inputSchema: {}, execute: async () => {
        const existing = await readJson(resultPath);
        if (existing) {
          await log("reused_recorded_result", { status: existing.status });
          return existing;
        }
        const pending = await stat(worktree).then(() => true, error => {
          if (error.code === "ENOENT") return false;
          throw error;
        });
        const result = pending
          ? { findingId: finding.id, status: "human_review", reason: "Interrupted candidate requires inspection before retry." }
          : await fixFinding(finding, {
              approved, repo, branch, worktree, expectedBase: commit,
              allowedFiles: [finding.file], requireFailingNodeTest: true,
              testCommand: { executable: process.execPath, args: ["--test", testFile] },
              verifyCommit, worker, onStage: log,
            });
        await save(resultPath, result);
        await log("repair_finished", { status: result.status, commit: result.commit, analysisId: result.analysisId });
        return result;
      },
    }));
    const workflow = defineWorkflow({ id: "patchwatch-repair", name: "Patchwatch approved repair", steps: [
      inputStep(), toolStep("repair", "approved_repair", { arguments: {} }),
      outputStep("final", { inputFrom: "nodes.repair.content" }),
    ] }).workflow;
    const runner = new AgentWorkflowRunner({
      runtime: new OmegaRuntime({ tools, providers: new ProviderRegistry() }), agents: [],
      onEvent: async event => {
        if (event.kind !== "workflow.checkpointed") return;
        await save(checkpointPath, event.checkpoint);
        await log("checkpoint_saved", { nodes: event.checkpoint.completedNodeIds });
      },
    });
    await log(checkpoint ? "workflow_resumed" : "workflow_started",
      { commit, findingId: finding.id, mode: worker ? "local_fixture" : "live" });
    return await (checkpoint
      ? runner.resume(workflow, { input }, { checkpoint })
      : runner.run(workflow, { input }));
  } finally {
    await rm(lockPath);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [manifestPath, output] = process.argv.slice(2);
  const { SONAR_TOKEN: token, SONAR_ORGANIZATION: organization, SONAR_PROJECT_KEY: projectKey } = process.env;
  if (!manifestPath || !output || !token || !organization || !projectKey)
    throw new Error("Provide a manifest, an output folder, and the three Sonar settings.");
  delete process.env.SONAR_TOKEN;
  delete process.env.GH_TOKEN;
  delete process.env.GITHUB_TOKEN;
  const result = await runRepair(await readJson(manifestPath), output, {
    verifyCommit: (cwd, revision) => analyzeCommit(cwd, revision,
      { host: "https://sonarcloud.io", token, organization, projectKey }),
  });
  console.log(JSON.stringify({ workflow: result.status, repair: result.output }));
  if (result.status !== "succeeded" || result.output?.status !== "verified") process.exitCode = 1;
}
