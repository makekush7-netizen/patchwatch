/**
 * Night Shift plugin contract v0.1.0  ->  put this at src/plugins/contract.ts
 *
 * RULES FOR EVERYONE
 * 1. A plugin DETECTS, PLANS and VERIFIES. It never calls Tirion, never commits,
 *    never pushes and never opens PRs. The shared core Fixer does that, so every
 *    fix goes through the same gate (tests + Sonar on the exact commit).
 * 2. detect() treats the repo as read-only. Write only inside ctx.workDir.
 * 3. Never put secret values in a Finding, a log line or a plan. Redact them.
 * 4. Finding ids must be stable between runs (use findingId()). The journal
 *    uses them to avoid redoing work after a crash.
 * 5. Changing this file needs a PR that all three owners approve. Changes must
 *    be additive (new optional fields only) so nobody's plugin breaks.
 */
import { createHash } from "node:crypto";

export const CONTRACT_VERSION = "0.1.0";

export type ScopeId =
  | "secrets" | "security" | "bugs" | "build" | "tests"
  | "dependencies" | "errorHandling" | "performance" | "docs";

export const ALL_SCOPES: readonly ScopeId[] = [
  "secrets", "security", "bugs", "build", "tests",
  "dependencies", "errorHandling", "performance", "docs"
];

export type Severity = "critical" | "high" | "medium" | "low";
/** safe = eligible for auto-fix, review = human decides, forbidden = never touch */
export type Risk = "safe" | "review" | "forbidden";

export interface Finding {
  id: string;               // from findingId(); stable across runs
  scope: ScopeId;
  rule: string;             // namespaced, e.g. "security/eval", "docs/missing-env-example"
  title: string;
  file?: string;            // repo-relative, forward slashes; omit for repo-wide findings
  line?: number;
  severity: Severity;
  confidence: number;       // 0..1
  evidence: string;         // what was observed. NEVER include secret values.
  recommendation: string;
  fixable: boolean;         // plugin believes a code change can resolve it
  source: "static" | "sonar" | "test-run" | "tool" | "llm";
}

/** What the core Fixer hands to Tirion. Produced by plugin.plan(). */
export interface FixPlan {
  findingId: string;
  risk: Risk;
  instruction: string;        // prompt for Tirion. No secrets.
  allowedFiles: string[];     // exact repo-relative paths; new files must be listed too
  mustNotChange?: string[];   // extra globs on top of the policy's forbiddenPaths
  maxChangedLines?: number;   // overrides policy default (lower only)
}

export interface Check { name: string; passed: boolean; detail: string }
/** Scope-specific proof, run in the fixed worktree AFTER core checks pass. */
export interface VerifyResult { passed: boolean; checks: Check[] }

/** The plugin's "rules". The core enforces these on every fix. */
export interface PluginPolicy {
  autoFixRules: string[];     // rule ids eligible for automatic fixing
  reviewRules: string[];      // rule ids that always go to a human
  forbiddenPaths: string[];   // globs this plugin may never change
  maxFilesChanged: number;
  maxLinesChanged: number;
  minConfidence: number;      // below this -> human review
}

export interface OptionSpec {
  type: "boolean" | "number" | "string";
  default: boolean | number | string;
  description: string;
}

export interface PluginManifest {
  id: ScopeId;
  name: string;
  version: string;
  owner: "kush" | "sachin" | "somya";
  description: string;
  /** Scopes that must be enabled for auto-fix here to be allowed (e.g. performance needs tests). */
  requires: ScopeId[];
  /** true = findings only, ever (secrets). Locked, not user-toggleable. */
  reportOnly: boolean;
  options?: Record<string, OptionSpec>;
}

export interface Command { exe: string; args: string[]; cwd?: string; timeoutMs?: number }
export interface CommandResult { code: number; stdout: string; stderr: string; timedOut: boolean }

export interface ProjectInfo {
  language: "js" | "ts" | "python" | "other";
  packageManager?: "npm" | "pnpm" | "yarn" | "pip";
  installCommand?: Command;
  buildCommand?: Command;
  testCommand?: Command;
  hasTests: boolean;
}

export interface SonarClient {
  /** Raw issues for the target project. Plugins filter by rule/type themselves. */
  issues(): Promise<Array<Record<string, unknown>>>;
}

export interface PluginContext {
  repo: string;                       // absolute path, read-only checkout
  workDir: string;                    // scratch space you may write to
  runId: string;
  project: ProjectInfo;
  options: Record<string, unknown>;   // this scope's options from the config
  run(cmd: Command): Promise<CommandResult>; // runs with a timeout; use instead of child_process
  sonar?: SonarClient;                // absent if Sonar isn't configured
  log(level: "info" | "warn" | "error", msg: string, data?: Record<string, unknown>): void;
  signal: AbortSignal;                // stop promptly when aborted
}

export interface Plugin {
  manifest: PluginManifest;
  policy: PluginPolicy;
  detect(ctx: PluginContext): Promise<Finding[]>;
  /** Omit for report-only plugins. Return null if no safe plan exists. */
  plan?(finding: Finding, ctx: PluginContext): Promise<FixPlan | null>;
  verify?(finding: Finding, ctx: PluginContext, workspace: string): Promise<VerifyResult>;
}

/** What every plugin CLI / run writes to runs/<runId>/findings/<scope>.json */
export interface ScanReport {
  contract: string;           // CONTRACT_VERSION
  scope: ScopeId;
  pluginVersion: string;
  startedAt: string;          // ISO
  finishedAt: string;         // ISO
  findings: Finding[];
  errors: string[];           // plugin failures. A crash must not kill the run.
}

/** User settings. Frozen when a run starts; its hash goes in the run log. */
export interface ScopeConfig { enabled: boolean; autoFix: boolean; options?: Record<string, unknown> }
export interface NightShiftConfig {
  version: 1;
  target: { repo: string; baseBranch: string };
  scopes: Record<ScopeId, ScopeConfig>;
  limits: { maxRuntimeHours: number; maxFixes: number; budgetUsd?: number };
}

export function findingId(scope: ScopeId, rule: string, file: string | undefined, anchor: string): string {
  // anchor = something stable like a symbol name or normalized snippet, NOT a line number
  return createHash("sha1").update([scope, rule, file ?? "", anchor].join("|")).digest("hex").slice(0, 16);
}

/** Applies the locks the user can't override. The orchestrator must call this before a run. */
export function resolveConfig(config: NightShiftConfig, plugins: Plugin[]): NightShiftConfig {
  const byId = new Map(plugins.map(p => [p.manifest.id, p.manifest]));
  const scopes = { ...config.scopes };
  for (const id of ALL_SCOPES) {
    const m = byId.get(id);
    const s = { ...scopes[id] };
    if (m?.reportOnly) s.autoFix = false;
    if (s.autoFix && m && m.requires.some(r => !scopes[r]?.enabled)) s.autoFix = false;
    if (!s.enabled) s.autoFix = false;
    scopes[id] = s;
  }
  return { ...config, scopes };
}
