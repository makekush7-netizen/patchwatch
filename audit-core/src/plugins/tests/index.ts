import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { checkProject, needsInstallCommand } from "../check-project.ts";
import { findingId, type Finding, type Plugin, type PluginContext } from "../contract.ts";
import { probeProject } from "../project-probe.ts";
import { policy } from "./policy.ts";

const coverageRule = "tests/coverage-review";
const noEvidenceRule = "tests/no-test-evidence";
const proposedTest = "tests/night-shift-main-flow.test.mjs";

function finding(
  rule: string,
  title: string,
  evidence: string,
  recommendation: string,
  options: { fixable?: boolean; source?: Finding["source"]; severity?: Finding["severity"] } = {}
): Finding {
  return {
    id: findingId("tests", rule, undefined, "project-tests"),
    scope: "tests",
    rule,
    title,
    severity: options.severity ?? "medium",
    confidence: 1,
    evidence,
    recommendation,
    fixable: options.fixable ?? false,
    source: options.source ?? "static"
  };
}

async function fileStatus(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

async function canProposeTest(ctx: PluginContext): Promise<boolean> {
  if (ctx.project.language !== "js" || ctx.project.packageManager !== "npm" ||
      ctx.project.testCommand?.exe !== "npm" ||
      ctx.project.testCommand.args.join(" ") !== "run test") return false;

  const manifestPath = join(ctx.repo, "package.json");
  const stat = await fileStatus(manifestPath);
  if (!stat?.isFile() || stat.size > 1024 * 1024) return false;
  let manifest;
  try {
    manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  } catch (error) {
    if (error instanceof SyntaxError) return false;
    throw error;
  }
  const testScript = manifest?.scripts?.test;
  if (typeof testScript !== "string" || testScript.trim() !== "node --test" || manifest.workspaces) return false;
  const directory = await fileStatus(join(ctx.repo, "tests"));
  if (directory && !directory.isDirectory()) return false;
  return !await fileStatus(join(ctx.repo, proposedTest));
}

export const testsPlugin: Plugin = {
  manifest: {
    id: "tests",
    name: "Test checks",
    version: "0.1.0",
    owner: "somya",
    description: "Checks the configured test command and flags coverage for human review.",
    requires: [],
    reportOnly: false
  },
  policy,

  async detect(ctx) {
    ctx.signal.throwIfAborted();
    const { hasTests, installCommand, testCommand } = ctx.project;
    if (!testCommand) {
      return [finding("tests/no-test-command", "Test command unavailable",
        hasTests ? "Project metadata indicates test setup, but no runnable command was identified."
          : "No test command or recognizable test setup was identified.",
        "Identify or configure the test command, then verify the suite.")];
    }
    if (needsInstallCommand(ctx.project, testCommand)) {
      return [finding("tests/no-install-command", "Install command unavailable",
        "The test runner needs a clean install, but project metadata did not supply an install command.",
        "Identify the package manager and configure a clean install command before running the tests.")];
    }

    const outcome = await checkProject(ctx, ctx.repo, installCommand, "test", testCommand);
    if (outcome.status !== "passed") {
      const action = outcome.step === "install" ? "Dependency install" : "Test command";
      const timedOut = outcome.status === "timeout";
      return [finding(`tests/${outcome.step}-${outcome.status}`,
        `${action} ${timedOut ? "timed out" : "failed"}`,
        `The configured ${action.toLowerCase()} ${timedOut ? "exceeded its time limit" : "exited with an error"} in a fresh project copy.`,
        outcome.step === "install" ? "Review installation and runner setup before retrying."
          : "Reproduce the failing test run and review behavior before changing tests.",
        { source: "test-run", severity: "high" })];
    }

    const fixable = await canProposeTest(ctx);
    if (!hasTests) {
      return [finding(noEvidenceRule, "Test setup needs review",
        "The test command completed successfully, but the probe did not identify any test files.",
        "Confirm which tests this command runs and include tests for the main user flows.",
        { source: "test-run", fixable })];
    }
    return [finding(coverageRule, "Review main user flow coverage",
      "The configured test command completed successfully. This check does not measure which user flows the suite covers.",
      "Compare the tests with the main user flows and review any proposed new assertions.",
      { source: "test-run", severity: "low", fixable })];
  },

  async plan(item, ctx) {
    ctx.signal.throwIfAborted();
    if (item.scope !== "tests" || (item.rule !== coverageRule && item.rule !== noEvidenceRule) || !item.fixable ||
        item.id !== findingId("tests", item.rule, undefined, "project-tests") ||
        !await canProposeTest(ctx)) return null;
    return {
      findingId: item.id,
      risk: "review",
      allowedFiles: [proposedTest],
      maxChangedLines: 100,
      instruction: "Propose one test for an important uncovered user flow that you can confirm from the app, its docs, and existing tests. Use the built-in Node test runner. Add only tests/night-shift-main-flow.test.mjs, with a concrete behavior assertion and synthetic inputs. Preserve all existing files, tests, and test configuration. Stop if the intended behavior or the coverage gap is unclear. A human must review the proposed test."
    };
  },

  async verify(item, ctx, workspace) {
    if ((item.rule === coverageRule || item.rule === noEvidenceRule) &&
        !(await fileStatus(join(workspace, proposedTest)))?.isFile()) {
      return { passed: false, checks: [{ name: "proposed test", passed: false, detail: "The allowed new test file is missing." }] };
    }
    const fresh = await probeProject(workspace, ctx.signal);
    if (!fresh.testCommand) {
      return { passed: false, checks: [{ name: "test command", passed: false, detail: "No test command is available after the change." }] };
    }
    if (needsInstallCommand(fresh, fresh.testCommand)) {
      return { passed: false, checks: [{ name: "test command", passed: false, detail: "No install command is available after the change." }] };
    }

    const outcome = await checkProject(ctx, workspace, fresh.installCommand, "test", fresh.testCommand);
    const passed = outcome.status === "passed";
    return {
      passed,
      checks: [{
        name: "test command",
        passed,
        detail: passed ? "The test command succeeded. Human coverage review is still required." : `${outcome.step}: ${outcome.status}`
      }]
    };
  }
};

export default testsPlugin;
