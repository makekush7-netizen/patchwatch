// Local crash recovery integration check. Requires the optional Omega package.
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
const dir = await mkdtemp(path.join(tmpdir(), "nightshift-omega-"));
const args = ["examples/omega-workflow.mjs", "fixtures/demo"];
function launch(pause) {
  const child = spawn(process.execPath, args, {
    env: { ...process.env, NIGHT_SHIFT_STATE_DIR: dir, NIGHT_SHIFT_TEST_PAUSE_AFTER: pause },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let stdout = "";
  child.stdout.on("data", chunk => { stdout += chunk; });
  const done = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code, signal) => resolve({ code, signal, stdout }));
  });
  child.stderr.resume();
  return { child, done };
}
let child;
try {
  const first = launch("security");
  child = first.child;
  let checkpoint;
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      checkpoint = JSON.parse(await readFile(path.join(dir, "checkpoint.json"), "utf8")).checkpoint;
      if (checkpoint.completedNodeIds.includes("security") && !checkpoint.completedNodeIds.includes("bugs")) break;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.ok(checkpoint?.completedNodeIds.includes("security"), "security checkpoint was not saved");
  assert.ok(!checkpoint.completedNodeIds.includes("bugs"), "interruption missed the selected checkpoint");
  const original = checkpoint.state.steps.find(step => step.nodeId === "security");
  assert.ok(original?.endedAt, "the checkpoint must contain the completed security step");
  const interruptedAt = new Date().toISOString();
  child.kill("SIGKILL");
  const killed = await first.done;
  assert.equal(killed.signal, "SIGKILL");
  const second = launch("");
  child = second.child;
  const resumed = await second.done;
  assert.equal(resumed.code, 0);
  assert.equal(JSON.parse(resumed.stdout).status, "succeeded");
  const finished = JSON.parse(await readFile(path.join(dir, "checkpoint.json"), "utf8")).checkpoint;
  const scans = finished.state.steps.filter(step => step.nodeId === "security");
  assert.equal(scans.length, 1, "the completed security step must not repeat");
  assert.equal(scans[0].endedAt, original.endedAt);
  console.log(JSON.stringify({
    status: "recovered", checkpointSavedAt: checkpoint.createdAt, interruptedAt,
    resumedFinishedAt: new Date().toISOString(), reusedNode: "security",
    originalNodeFinishedAt: original.endedAt, nodeRuns: scans.length, workflow: "read-only Omega rehearsal",
  }, null, 2));
} finally {
  child?.kill();
  await rm(dir, { recursive: true, force: true });
}
