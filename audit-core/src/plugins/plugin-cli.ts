import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { CONTRACT_VERSION, type Command, type CommandResult, type Plugin, type ScanReport } from "./contract.ts";
import { isWithin } from "./isolated-project.ts";
import { probeProject } from "./project-probe.ts";

const outputLimit = 8 * 1024 * 1024;
const packageExecutables = new Set(["npm", "pnpm", "yarn", "python"]);
const commandFailure = { code: 1, stdout: "", stderr: "", timedOut: false };

function execute(cmd: Command, cwd: string, env: NodeJS.ProcessEnv, signal: AbortSignal): Promise<CommandResult> {
  return new Promise((resolve) => {
    let timedOut = false;
    let invalidOutput = false;
    let bytes = 0;
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    const separateGroup = process.platform !== "win32";
    const child = spawn(cmd.exe, cmd.args, {
      cwd, env, detached: separateGroup, shell: false, stdio: ["ignore", "pipe", "pipe"]
    });

    function stop() {
      if (!child.pid) return;
      try {
        if (separateGroup) process.kill(-child.pid, "SIGKILL");
        else child.kill("SIGTERM");
      } catch {
        // The command may have already ended.
      }
    }

    const deadline = setTimeout(() => {
      timedOut = true;
      stop();
    }, cmd.timeoutMs ?? 60_000);
    signal.addEventListener("abort", stop, { once: true });
    if (signal.aborted) stop();

    function collect(chunk: Buffer, destination: Buffer[]) {
      bytes += chunk.length;
      if (bytes > outputLimit) {
        invalidOutput = true;
        stop();
      } else {
        destination.push(chunk);
      }
    }

    child.stdout.on("data", (chunk: Buffer) => collect(chunk, stdout));
    child.stderr.on("data", (chunk: Buffer) => collect(chunk, stderr));
    child.on("error", () => { invalidOutput = true; });
    child.on("exit", () => {
      if (separateGroup) stop();
    });
    child.on("close", (code) => {
      clearTimeout(deadline);
      signal.removeEventListener("abort", stop);
      if (invalidOutput || signal.aborted) {
        resolve({ ...commandFailure, timedOut });
      } else {
        resolve({
          code: code ?? 1, stdout: Buffer.concat(stdout).toString("utf8"),
          stderr: Buffer.concat(stderr).toString("utf8"), timedOut
        });
      }
    });
  });
}

export async function runPluginCLI(plugin: Plugin, args = process.argv.slice(2)): Promise<void> {
  const [input, ...flags] = args;
  if (!input || input.startsWith("--") || flags.length > 1 || flags.some(flag => flag !== "--run-scripts")) {
    console.error(`Usage: node src/plugins/${plugin.manifest.id}/cli.ts <owned-app-root> [--run-scripts]`);
    process.exitCode = 2;
    return;
  }

  const report: ScanReport = {
    contract: CONTRACT_VERSION,
    scope: plugin.manifest.id,
    pluginVersion: plugin.manifest.version,
    startedAt: new Date().toISOString(),
    finishedAt: "",
    findings: [],
    errors: []
  };
  const scriptMode = flags.includes("--run-scripts");
  const readsGit = plugin.manifest.id === "secrets";
  let scratch: string | undefined;
  const controller = new AbortController();
  const interrupt = () => controller.abort();
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  const warnings = new Set<string>();
  let failure = "Could not read the target project.";
  try {
    const repo = await realpath(input);
    if (!readsGit && !scriptMode) {
      failure = "This check runs project scripts. Use --run-scripts only for a project you own and trust.";
      throw new Error();
    }
    const project = readsGit ? { language: "other" as const, hasTests: false } : await probeProject(repo, controller.signal);
    scratch = await mkdtemp(join(tmpdir(), "nightshift-plugin-"));
    const workDir = await realpath(scratch);
    const home = join(workDir, "home");
    await mkdir(home);
    const env = {
      PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
      HOME: home, USERPROFILE: home, TMPDIR: workDir, TEMP: workDir, TMP: workDir, CI: "true",
      GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
      GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", GIT_NO_LAZY_FETCH: "1"
    };

    const pythonEnvironments = new Map<string, string>();

    failure = readsGit
      ? "Secrets scan could not complete. Results may be incomplete."
      : "The check could not complete. Check the project copy and its configured tools.";
    report.findings = await plugin.detect({
      repo, workDir, project, runId: randomUUID(), signal: controller.signal,
      options: {},
      log(level, message) {
        if (level === "warn" || level === "error") warnings.add(message);
      },
      async run(cmd) {
        const cwd = await realpath(cmd.cwd ?? repo);
        const allowed = readsGit
          ? cmd.exe === "git" && cwd === repo
          : scriptMode && packageExecutables.has(cmd.exe) && isWithin(workDir, cwd);
        if (!allowed) return commandFailure;
        if (cmd.exe !== "python") return execute(cmd, cwd, env, controller.signal);

        let interpreter = pythonEnvironments.get(cwd);
        if (!interpreter) {
          const venv = await mkdtemp(join(workDir, "python-"));
          const setup = await execute({
            exe: "python", args: ["-m", "venv", venv], timeoutMs: 120_000
          }, cwd, env, controller.signal);
          if (setup.code !== 0 || setup.timedOut) return setup;
          interpreter = process.platform === "win32"
            ? join(venv, "Scripts", "python.exe")
            : join(venv, "bin", "python");
          pythonEnvironments.set(cwd, interpreter);
        }
        return execute({ ...cmd, exe: interpreter }, cwd, env, controller.signal);
      }
    });
  } catch {
    report.errors.push(controller.signal.aborted ? "Scan cancelled." : failure);
  } finally {
    process.removeListener("SIGINT", interrupt);
    process.removeListener("SIGTERM", interrupt);
    if (scratch) {
      try {
        await rm(scratch, { recursive: true, force: true });
      } catch {
        report.errors.push("Could not remove the scratch directory.");
      }
    }
  }
  report.errors.push(...warnings);
  report.finishedAt = new Date().toISOString();
  console.log(JSON.stringify(report, null, 2));
  if (report.errors.length) process.exitCode = 1;
}
