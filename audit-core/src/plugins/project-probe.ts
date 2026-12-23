import { lstat, readFile, readdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import type { Command, ProjectInfo } from "./contract.ts";

type NodeManager = "npm" | "pnpm" | "yarn";

const ignoredDirs = new Set([
  ".git", "node_modules", "dist", "build", "coverage", "vendor", "__pycache__", "runs"
]);
const nodeTest = /(?:[.](?:test|spec)\.[cm]?[jt]sx?$)|(?:(?:^|\/)(?:tests?|__tests__)\/.*\.[cm]?[jt]sx?$)/;
const pythonTest = /(?:^|\/)(?:test_[^/]+|[^/]+_test)\.py$/;

async function localFile(root: string, name: string) {
  try {
    const info = await lstat(join(root, name));
    return info.isFile() ? info : undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

async function readMetadata(root: string, name: string): Promise<string | undefined> {
  const file = await localFile(root, name);
  if (!file) return undefined;
  if (file.size > 1024 * 1024) throw new Error(`${name} is too large to probe`);
  return readFile(join(root, name), "utf8");
}

async function inspectFiles(root: string, signal?: AbortSignal) {
  const pending = [""];
  const signals = { ts: false, js: false, python: false, nodeTests: false, pythonTests: false };
  while (pending.length) {
    signal?.throwIfAborted();
    const relative = pending.pop()!;
    for (const entry of await readdir(join(root, relative), { withFileTypes: true })) {
      const path = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory() && !entry.name.startsWith(".") && !ignoredDirs.has(entry.name)) {
        pending.push(path);
      }
      if (!entry.isFile()) continue;
      signals.ts ||= /\.[cm]?tsx?$/.test(entry.name) && !/\.d\.[cm]?ts$/.test(entry.name);
      signals.js ||= /\.[cm]?jsx?$/.test(entry.name);
      signals.python ||= entry.name.endsWith(".py");
      signals.nodeTests ||= nodeTest.test(path);
      signals.pythonTests ||= pythonTest.test(path);
    }
  }
  return signals;
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function command(exe: string, args: string[], cwd: string, timeoutMs: number): Command {
  return { exe, args, cwd, timeoutMs };
}

async function detectNodeManager(root: string, declared: unknown) {
  const locks = {
    npm: Boolean(await localFile(root, "package-lock.json") || await localFile(root, "npm-shrinkwrap.json")),
    pnpm: Boolean(await localFile(root, "pnpm-lock.yaml")),
    yarn: Boolean(await localFile(root, "yarn.lock"))
  };
  const present = (Object.keys(locks) as NodeManager[]).filter(manager => locks[manager]);
  if (typeof declared === "string") {
    const match = /^(npm|pnpm|yarn)@(.+)$/.exec(declared);
    if (!match) return undefined;
    return { manager: match[1] as NodeManager, version: match[2], locks };
  }
  if (present.length > 1) return undefined;
  return { manager: present[0] ?? "npm", version: undefined, locks } as const;
}

async function nodeProject(
  root: string, manifest: Record<string, unknown>, files: Awaited<ReturnType<typeof inspectFiles>>
): Promise<ProjectInfo> {
  const scripts = object(manifest.scripts);
  const build = typeof scripts.build === "string" && scripts.build.trim() !== "";
  const testScript = typeof scripts.test === "string" ? scripts.test.trim() : "";
  const placeholder = /no test specified/i.test(testScript);
  const test = Boolean(testScript) && !placeholder;
  const info: ProjectInfo = {
    language: files.ts || await localFile(root, "tsconfig.json") ? "ts" : "js",
    hasTests: files.nodeTests
  };
  const detected = await detectNodeManager(root, manifest.packageManager);
  if (!detected) return info;

  const { manager, version, locks } = detected;
  info.packageManager = manager;
  if (build) info.buildCommand = command(manager, ["run", "build"], root, 300_000);
  if (test) info.testCommand = command(manager, ["run", "test"], root, 300_000);

  if (manager === "npm") {
    info.installCommand = command(manager, [locks.npm ? "ci" : "install"], root, 600_000);
  } else if (manager === "pnpm") {
    info.installCommand = command(manager, locks.pnpm ? ["install", "--frozen-lockfile"] : ["install"], root, 600_000);
  } else if (!locks.yarn) {
    info.installCommand = command(manager, ["install"], root, 600_000);
  } else if (version || await localFile(root, ".yarnrc.yml")) {
    const lockFlag = version?.startsWith("1.") ? "--frozen-lockfile" : "--immutable";
    info.installCommand = command(manager, ["install", lockFlag], root, 600_000);
  }
  return info;
}

/** Populate ctx.project from an app root without executing code or writing to it. */
export async function probeProject(repo: string, signal?: AbortSignal): Promise<ProjectInfo> {
  signal?.throwIfAborted();
  const root = await realpath(repo);
  const manifestText = await readMetadata(root, "package.json");
  const files = await inspectFiles(root, signal);

  if (manifestText !== undefined) {
    let manifest: unknown;
    try {
      manifest = JSON.parse(manifestText);
    } catch {
      throw new Error("Invalid package.json");
    }
    if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
      throw new Error("package.json must contain an object");
    }
    return nodeProject(root, object(manifest), files);
  }

  const requirements = await readMetadata(root, "requirements.txt");
  const pyproject = await localFile(root, "pyproject.toml");
  if (files.python || requirements !== undefined || pyproject) {
    const info: ProjectInfo = { language: "python", hasTests: files.pythonTests };
    if (requirements !== undefined) {
      info.packageManager = "pip";
      info.installCommand = command("python", ["-m", "pip", "install", "-r", "requirements.txt"], root, 600_000);
    }
    if (files.pythonTests &&
        (requirements?.split(/\r?\n/).some(line => /^pytest(?=\s|[<>=!~;#\[]|$)/i.test(line.trimStart())) ||
          await localFile(root, "pytest.ini"))) {
      info.testCommand = command("python", ["-m", "pytest"], root, 300_000);
    }
    return info;
  }

  return {
    language: files.ts ? "ts" : files.js ? "js" : "other",
    hasTests: files.nodeTests
  };
}
