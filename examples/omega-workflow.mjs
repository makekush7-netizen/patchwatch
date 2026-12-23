// Run after building and installing @future-agi/omega-core in this package.
import { AgentWorkflowRunner, OmegaRuntime, ProviderRegistry, ToolRegistry,
  defineWorkflow, inputStep, outputStep, tool, toolStep } from "@future-agi/omega-core";
import { scanSecurity, scanBugs, scanPerformance, triage, writeReviewReport } from "../dist/index.js";
import { mkdir, readFile, writeFile, rename } from "node:fs/promises";
import path from "node:path";

const root = path.resolve(process.argv[2] ?? "fixtures/demo");
const fixtureTests = process.env.NIGHT_SHIFT_FIXTURE_TESTS === "1";
const fixtureTestsByRoot = new Map([
  [path.resolve("fixtures/inventory-app"), "tests/pricing.test.mjs"],
  [path.resolve("fixtures/fulfillment-app"), "tests/dispatch.test.mjs"]
]);
if (fixtureTests && !fixtureTestsByRoot.has(root))
  throw new Error("Fixture tests are limited to the bundled sample apps.");
const stateDir = path.resolve(process.env.NIGHT_SHIFT_STATE_DIR ?? ".nightshift");
await mkdir(stateDir, { recursive: true });
const checkpointPath = path.join(stateDir, "checkpoint.json");
const tools = new ToolRegistry();
tools.register(tool({
  name: "security_scan", description: "Scan an authorized project for security patterns.",
  inputSchema: { root: "string" }, execute: async ({ root }) => scanSecurity(root)
}));
tools.register(tool({
  name: "performance_scan", description: "Find performance suggestions.",
  inputSchema: { root: "string" }, execute: async ({ root }) => scanPerformance(root)
}));
tools.register(tool({
  name: "bug_scan", description: "Collect configured bug findings.",
  inputSchema: { root: "string" }, execute: async ({ root }) => scanBugs(root, fixtureTests ? {
    testCommand: { executable: process.execPath, args: ["--test", fixtureTestsByRoot.get(root)] }
  } : {})
}));
tools.register(tool({
  name: "triage_findings", description: "Rank findings for human review.",
  inputSchema: { security: "array", bugs: "array", performance: "array" },
  execute: ({ security, bugs, performance }) => triage([...security, ...bugs, ...performance])
}));
const workflow = defineWorkflow({
  id: "night-shift-review", name: "Night Shift review",
  steps: [
    inputStep(),
    toolStep("security", "security_scan", { arguments: { root: "{{input.root}}" } }),
    toolStep("bugs", "bug_scan", { arguments: { root: "{{input.root}}" } }),
    toolStep("performance", "performance_scan", { arguments: { root: "{{input.root}}" } }),
    toolStep("triage", "triage_findings", { arguments: {
      security: "{{nodes.security.content}}", bugs: "{{nodes.bugs.content}}", performance: "{{nodes.performance.content}}"
    } }),
    outputStep("final", { inputFrom: "nodes.triage.content" })
  ]
}).workflow;
const runner = new AgentWorkflowRunner({
  runtime: new OmegaRuntime({ tools, providers: new ProviderRegistry() }),
  agents: [],
  onEvent: async event => {
    if (event.kind !== "workflow.checkpointed") return;
    await writeFile(checkpointPath + ".tmp", JSON.stringify({ checkpoint: event.checkpoint }));
    await rename(checkpointPath + ".tmp", checkpointPath);
    if (process.env.NIGHT_SHIFT_TEST_PAUSE_AFTER &&
        event.checkpoint.completedNodeIds.includes(process.env.NIGHT_SHIFT_TEST_PAUSE_AFTER))
      await new Promise(resolve => setTimeout(resolve, 30000));
  }
});
let saved;
try { saved = JSON.parse(await readFile(checkpointPath, "utf8")); }
catch (error) { if (error.code !== "ENOENT") throw error; }
if (saved && (saved.checkpoint.state.input.root !== root ||
    Boolean(saved.checkpoint.state.input.fixtureTests) !== fixtureTests))
  throw new Error("Saved checkpoint uses different inputs. Choose a new state directory.");
const result = saved
  ? await runner.resume(workflow, { input: saved.checkpoint.state.input }, { checkpoint: saved.checkpoint })
  : await runner.run(workflow, { input: { root, fixtureTests } });
if (result.status === "succeeded") {
  const findings = [...result.output.autoFix, ...result.output.humanReview];
  await writeReviewReport(stateDir, {
    target: path.basename(root), generatedAt: new Date().toISOString(), findings,
    tests: !fixtureTests ? "not_run" : findings.some(f => f.rule === "test-command-failed") ? "failed" : "passed",
    sonar: "pending"
  });
}
console.log(JSON.stringify({ status: result.status, output: result.output, reportDirectory: stateDir }, null, 2));
