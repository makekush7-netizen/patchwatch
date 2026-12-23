import { appendFile, mkdir, open, readFile, readdir, realpath, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { runRepair } from "./repair-workflow.mjs";

const { values } = parseArgs({ options: {
  "run-id": { type: "string" },
  seconds: { type: "string", default: "21600" },
} });
const duration = Number(values.seconds);
const runId = values["run-id"];
if (typeof runId !== "string" || !/^[a-zA-Z0-9_-]{1,48}$/.test(runId) ||
    !Number.isSafeInteger(duration) || duration < 1 || duration > 86400)
  throw new Error("Specify --run-id with letters, numbers, dashes or underscores and optionally --seconds (1–86400).");
const root = fileURLToPath(new URL("../runs", import.meta.url));
await mkdir(root, { recursive: true, mode: 0o700 });
const physicalRoot = await realpath(root);
const directory = join(physicalRoot, runId);
const queue = join(directory, "queue");
const output = join(directory, "evidence");
for (const folder of [directory, queue, output]) {
  await mkdir(folder, { recursive: true, mode: 0o700 });
  if (await realpath(folder) !== folder) throw new Error("Run directories must not use symbolic links.");
}
const lockPath = join(output, ".queue-active");
const lock = await open(lockPath, "wx", 0o600);
await lock.writeFile(String(process.pid));
await lock.close();

const startedAt = new Date().toISOString();
const clock = performance.now();
const deadline = clock + duration * 1000;
const jobs = new Map();
const observations = [];
let interrupted = false;
let clockGap = false;
let status = "interrupted";
let lastSonar = {};
let lastIdle = 0;
const stop = new AbortController();
function interrupt() { interrupted = true; stop.abort(); }
process.on("SIGINT", interrupt);
process.on("SIGTERM", interrupt);

async function record(kind, details = {}) {
  await appendFile(join(output, "night-shift.jsonl"),
    JSON.stringify({ at: new Date().toISOString(), kind, ...details }) + "\n", "utf8");
}

async function flush() {
  const temporary = join(output, "summary.tmp");
  await writeFile(temporary, JSON.stringify({ startedAt, plannedSeconds: duration,
    updatedAt: new Date().toISOString(), elapsedSeconds: (performance.now() - clock) / 1000,
    status, clockGap, jobs: [...jobs.values()], observations }, null, 2) + "\n", { mode: 0o600 });
  await rename(temporary, join(output, "summary.json"));
}

async function inspectSonar() {
  const targets = [
    { parameter: "branch", id: "main" },
    { parameter: "pullRequest", id: "1" },
  ];
  for (const { parameter, id } of targets) {
    const url = new URL("https://sonarcloud.io/api/qualitygates/project_status");
    url.searchParams.set("projectKey", "makekush7-netizen_patchwatch");
    url.searchParams.set(parameter, id);
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(8_000) });
      if (!response.ok) throw new Error("Sonar request failed.");
      const project = (await response.json()).projectStatus;
      const result = { parameter, id, status: project.status, failingMetrics: project.conditions
        .filter(condition => condition.status === "ERROR").map(condition => condition.metricKey) };
      const fingerprint = JSON.stringify(result);
      if (lastSonar[parameter] !== fingerprint) {
        lastSonar = { ...lastSonar, [parameter]: fingerprint };
        observations.push(result);
        await record("public_sonar_observation", result);
      }
    } catch {
      await record("sonar_poll_unavailable", { parameter, id });
    }
  }
}

try {
  status = "running";
  await record("session_started", { pid: process.pid, duration });
  await flush();
  while (!interrupted && performance.now() < deadline) {
    let ranJob = false;
    for (const entry of await readdir(queue, { withFileTypes: true })) {
      if (interrupted || performance.now() >= deadline) break;
      if (!entry.isFile() || !/^[\w-]+\.json$/.test(entry.name) || jobs.has(entry.name)) continue;
      ranJob = true;
      const jobDir = join(output, entry.name.slice(0, -5));
      await record("job_started", { job: entry.name });
      try {
        const manifest = JSON.parse(await readFile(join(queue, entry.name), "utf8"));
        const result = await runRepair(manifest, jobDir, {
          // No authenticated analysis of a new local commit is available to this worker.
          // Public project observations below never stand in for that verdict.
          verifyCommit: async () => ({ passed: false, analysisId: "" }),
        });
        jobs.set(entry.name, { job: entry.name, workflow: result.status, repair: result.output });
      } catch (error) {
        jobs.set(entry.name, { job: entry.name, workflow: "failed", error: error.name });
      }
      await record("job_finished", jobs.get(entry.name));
      await flush();
    }
    await inspectSonar();
    if (!ranJob && performance.now() - lastIdle >= 300_000) {
      lastIdle = performance.now();
      await record("waiting_for_work", { reason: "No additional approved repair manifests" });
    }
    await flush();
    const wait = Math.min(60_000, deadline - performance.now());
    if (wait <= 0 || interrupted) break;
    const before = Date.now();
    try { await delay(wait, undefined, { signal: stop.signal }); }
    catch (error) { if (!interrupted) throw error; }
    if (!interrupted && Date.now() - before - wait > 30_000) {
      clockGap = true;
      await record("wake_gap_detected");
    }
  }
  if (!interrupted) status = clockGap ? "completed_with_clock_gap" : "completed";
} finally {
  if (!interrupted && status === "running") status = "failed";
  await record("session_finished", { status });
  await flush();
  await rm(lockPath);
  process.removeListener("SIGINT", interrupt);
  process.removeListener("SIGTERM", interrupt);
}
