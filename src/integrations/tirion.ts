import { execFile } from "node:child_process";
import { promisify } from "node:util";
const run = promisify(execFile);
export async function runTirion(workspace: string, prompt: string): Promise<unknown> {
  const provider = process.env.PATCHWATCH_TIRION_PROVIDER;
  const model = process.env.PATCHWATCH_TIRION_MODEL;
  if (Boolean(provider) !== Boolean(model)) {
    throw new Error("Set both PATCHWATCH_TIRION_PROVIDER and PATCHWATCH_TIRION_MODEL.");
  }
  const modelArguments = provider && model
    ? ["--build-provider-profile", provider, "--build-base-model", model]
    : [];
  const { stdout } = await run("tirion", [
    ...modelArguments,
    "--cd", workspace, "--prompt", prompt, "--format", "result-json",
    "--max-model-requests", "8",
    "--prompt-permission-mode", "fail-on-ask", "--timeout", "300"
  ], { timeout: 315000, maxBuffer: 10 * 1024 * 1024 });
  return JSON.parse(stdout) as unknown;
}
