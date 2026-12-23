import { cp, lstat, mkdtemp, realpath, rm } from "node:fs/promises";
import { basename, isAbsolute, join, relative, sep } from "node:path";
import type { PluginContext } from "./contract.ts";

const excluded = new Set([
  ".git", ".nightshift-scratch", "node_modules", ".venv", ".pytest_cache",
  "__pycache__", ".next", ".nuxt", ".tox", ".turbo", "coverage"
]);

export function isWithin(root: string, path: string): boolean {
  const child = relative(root, path);
  return !isAbsolute(child) && child !== ".." && !child.startsWith(".." + sep);
}

/** Run against a disposable copy so normal package scripts can write generated files. */
export async function withProjectCopy<T>(
  ctx: PluginContext, source: string, callback: (workspace: string) => Promise<T>
): Promise<T> {
  ctx.signal.throwIfAborted();
  const root = await realpath(source);
  const scratch = await realpath(ctx.workDir);
  if (isWithin(root, scratch)) {
    throw new Error("The project copy requires scratch space outside the source project.");
  }

  const holder = await mkdtemp(join(scratch, "project-"));
  const copy = join(holder, "checkout");
  try {
    await cp(root, copy, {
      recursive: true,
      filter: async (path) => {
        ctx.signal.throwIfAborted();
        if (path === root) return true;
        const name = basename(path);
        if (excluded.has(name) || (/^\.env(?:$|\.)/.test(name) && name !== ".env.example")) {
          return false;
        }
        if ((await lstat(path)).isSymbolicLink()) {
          throw new Error("Build and test copies do not support source symlinks.");
        }
        return true;
      }
    });
    return await callback(copy);
  } finally {
    await rm(holder, { recursive: true, force: true });
  }
}
