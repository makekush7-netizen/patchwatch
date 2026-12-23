import type { Command, PluginContext, ProjectInfo } from "./contract.ts";
import { withProjectCopy } from "./isolated-project.ts";

type Step = "install" | "build" | "test";

export interface ProjectCheckOutcome {
  step: Step;
  status: "passed" | "failed" | "timeout";
}

export function needsInstallCommand(project: ProjectInfo, action: Command): boolean {
  if (project.installCommand) return false;
  return Boolean(project.packageManager) || ["npm", "pnpm", "yarn"].includes(action.exe) ||
    (action.exe === "python" && action.args[0] === "-m" && action.args[1] === "pytest");
}

/** Run through the caller's isolated runner. Command output is never part of a finding. */
export async function checkProject(
  ctx: PluginContext,
  source: string,
  install: Command | undefined,
  step: "build" | "test",
  action: Command
): Promise<ProjectCheckOutcome> {
  ctx.signal.throwIfAborted();
  return withProjectCopy(ctx, source, async workspace => {
    if (install) {
      const installed = await runStep(ctx, workspace, "install", install);
      if (installed.status !== "passed") return installed;
    }
    return runStep(ctx, workspace, step, action);
  });
}

async function runStep(
  ctx: PluginContext,
  workspace: string,
  step: Step,
  command: Command
): Promise<ProjectCheckOutcome> {
  ctx.signal.throwIfAborted();
  const result = await ctx.run({ ...command, cwd: workspace });
  ctx.signal.throwIfAborted();
  return {
    step,
    status: result.timedOut ? "timeout" : result.code === 0 ? "passed" : "failed"
  };
}
