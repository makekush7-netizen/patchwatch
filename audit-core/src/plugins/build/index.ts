import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { checkProject, needsInstallCommand } from "../check-project.ts";
import { findingId, type Finding, type Plugin, type PluginContext } from "../contract.ts";
import { probeProject } from "../project-probe.ts";
import { policy } from "./policy.ts";

const typoRule = "build/misspelled-build-script";
const supportedCompilerScripts = new Set(["tsc", "tsc -p tsconfig.json", "tsc --project tsconfig.json"]);

function finding(
  rule: string,
  title: string,
  evidence: string,
  recommendation: string,
  options: { file?: string; fixable?: boolean; source?: Finding["source"] } = {}
): Finding {
  return {
    id: findingId("build", rule, options.file, "project-build"),
    scope: "build",
    rule,
    title,
    file: options.file,
    severity: options.source === "tool" ? "high" : "medium",
    confidence: 1,
    evidence,
    recommendation,
    fixable: options.fixable ?? false,
    source: options.source ?? "static"
  };
}

async function hasBuildScriptTypo(ctx: PluginContext): Promise<boolean> {
  if (ctx.project.language !== "ts" || ctx.project.packageManager !== "npm" || ctx.project.buildCommand) {
    return false;
  }
  const path = join(ctx.repo, "package.json");
  try {
    const stat = await lstat(path);
    if (!stat.isFile() || stat.size > 1024 * 1024) return false;
    const manifest = JSON.parse(await readFile(path, "utf8"));
    if (!manifest || typeof manifest !== "object" || manifest.workspaces || manifest.scripts?.build !== undefined) {
      return false;
    }
    if (manifest.scripts?.prebuild !== undefined || manifest.scripts?.postbuild !== undefined) {
      return false;
    }
    if (!supportedCompilerScripts.has(manifest.scripts?.buid) ||
        typeof (manifest.devDependencies?.typescript ?? manifest.dependencies?.typescript) !== "string") {
      return false;
    }
    return (await lstat(join(ctx.repo, "tsconfig.json"))).isFile();
  } catch (error) {
    if (error instanceof SyntaxError || (error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

export const buildPlugin: Plugin = {
  manifest: {
    id: "build",
    name: "Clean build",
    version: "0.1.0",
    owner: "somya",
    description: "Checks install and build from a fresh project copy.",
    requires: [],
    reportOnly: false
  },
  policy,

  async detect(ctx) {
    ctx.signal.throwIfAborted();
    const { installCommand, buildCommand } = ctx.project;
    if (!buildCommand) {
      if (await hasBuildScriptTypo(ctx)) {
        return [finding(typoRule, "Build script appears misspelled",
          "The npm manifest declares the standard TypeScript compiler command under buid and has no build script.",
          "Add a build script that uses the existing compiler command.",
          { file: "package.json", fixable: true })];
      }
      return [finding("build/no-build-command", "Build command unavailable",
        "Project metadata did not supply a build command.",
        "Configure the documented build command if this project has a build step.")];
    }
    if (needsInstallCommand(ctx.project, buildCommand)) {
      return [finding("build/no-install-command", "Install command unavailable",
        "The build uses a package tool, but project metadata did not supply an install command.",
        "Identify the package manager and configure a clean install command before running the build.")];
    }

    const outcome = await checkProject(ctx, ctx.repo, installCommand, "build", buildCommand);
    if (outcome.status === "passed") return [];
    const action = outcome.step === "install" ? "Dependency install" : "Build";
    const timedOut = outcome.status === "timeout";
    return [finding(`build/${outcome.step}-${outcome.status}`,
      `${action} ${timedOut ? "timed out" : "failed"}`,
      `The configured ${action.toLowerCase()} command ${timedOut ? "exceeded its time limit" : "exited with an error"} in a fresh project copy.`,
      outcome.step === "install"
        ? "Review dependency installation, the lockfile, and runner setup before retrying."
        : "Reproduce the build in development and investigate the failure.",
      { source: "tool" })];
  },

  async plan(item, ctx) {
    ctx.signal.throwIfAborted();
    if (item.scope !== "build" || item.rule !== typoRule || !item.fixable ||
        item.id !== findingId("build", typoRule, "package.json", "project-build") ||
        !await hasBuildScriptTypo(ctx)) return null;
    return {
      findingId: item.id,
      risk: "safe",
      instruction: "In package.json, add a scripts.build entry with the same command as scripts.buid. Keep scripts.buid and every other manifest entry unchanged. Do not change dependencies, compiler configuration, or tests.",
      allowedFiles: ["package.json"],
      maxChangedLines: 6
    };
  },

  async verify(item, ctx, workspace) {
    const fresh = await probeProject(workspace, ctx.signal);
    if (!fresh.buildCommand) {
      return { passed: false, checks: [{ name: "clean build", passed: false, detail: "Build command is unavailable after the change." }] };
    }
    if (needsInstallCommand(fresh, fresh.buildCommand)) {
      return { passed: false, checks: [{ name: "clean build", passed: false, detail: "Install command is unavailable after the change." }] };
    }
    if (item.rule === typoRule) {
      if (!await hasBuildScriptTypo(ctx)) {
        return { passed: false, checks: [{ name: "build script edit", passed: false, detail: "The original manifest no longer qualifies for the build alias fix." }] };
      }
      const originalPath = join(ctx.repo, "package.json");
      const fixedPath = join(workspace, "package.json");
      const before = JSON.parse(await readFile(originalPath, "utf8"));
      const after = JSON.parse(await readFile(fixedPath, "utf8"));
      const expected = { ...before, scripts: { ...before.scripts, build: before.scripts.buid } };
      if (!sameJson(expected, after)) {
        return { passed: false, checks: [{ name: "build script edit", passed: false, detail: "Expected only the build alias to be added." }] };
      }
    }
    const outcome = await checkProject(ctx, workspace, fresh.installCommand, "build", fresh.buildCommand);
    const passed = outcome.status === "passed";
    return {
      passed,
      checks: [{ name: "clean build", passed, detail: passed ? "Clean build completed successfully." : `${outcome.step}: ${outcome.status}` }]
    };
  }
};

function sameJson(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (typeof left !== "object" || left === null || typeof right !== "object" || right === null ||
      Array.isArray(left) !== Array.isArray(right)) return false;
  const a = left as Record<string, unknown>;
  const b = right as Record<string, unknown>;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length &&
    keys.every(key => Object.hasOwn(b, key) && sameJson(a[key], b[key]));
}

export default buildPlugin;
