import { constants } from "node:fs";
import { open, opendir } from "node:fs/promises";
import { join } from "node:path";
import { findingId, type Finding, type Plugin, type PluginContext } from "../contract.ts";
import { secretRules, secretsPolicy } from "./policy.ts";

const MAX_FILE_BYTES = 256 * 1024;
const MAX_ENTRIES = 15_000;
const MAX_TREE_BYTES = 32 * 1024 * 1024;
const MAX_HISTORY_COMMITS = 200;
const skippedDirectories = new Set([
  ".git", ".venv", "venv", "node_modules", "__pycache__", "vendor", "dist", "build", "coverage", "runs"
]);

type SecretRule = typeof secretRules.assignment | typeof secretRules.token | typeof secretRules.privateKey;
type Origin = "working tree" | "Git history";
type Reporter = (rule: SecretRule, origin: Origin, file?: string, line?: number) => void;

const privateKeyPattern = /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/;
const tokenPattern = /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|xox[baprs]-[A-Za-z0-9-]{20,})\b/;
const assignmentPattern = /\b([A-Za-z][A-Za-z0-9_.-]{0,96})["']?\s*[:=]\s*(?:"([^"\r\n]*)"|'([^'\r\n]*)'|([^"'\s,#;}]+))/g;
const credentialName = /(?:^|[_.-])(?:password|passwd|pwd|secret(?:[_-]?(?:access[_-]?)?key)?|(?:api|access|private)[_-]?key|(?:(?:access|auth|refresh)[_-]?)?token)$/i;
const camelCaseCredentialName = /(?:Password|Passwd|Secret|SecretKey|SecretAccessKey|ApiKey|PrivateKey|AccessToken|AuthToken|RefreshToken)$/;
const placeholderPattern = /^(?:\$|<|\{|\[|process\.|os\.|import\.meta\.|(?:env|config)\[|(?:getenv|credentials|secretmanager)\b|(?:example|sample|placeholder|your)[_-]|(?:password|secret|token|admin|test|changeme|change[_-]me|replace[_-]me|none|null|undefined|false|true|xxxx+)\s*$)/i;
const historyFilter = "[Pp][Aa][Ss][Ss]|[Pp][Ww][Dd]|[Kk][Ee][Yy]|[Tt][Oo][Kk][Ee][Nn]|[Ss][Ee][Cc][Rr][Ee][Tt]|gh[pousr]_|github_pat_|xox[baprs]-";

function reportLine(text: string, origin: Origin, report: Reporter, file?: string, line?: number) {
  const privateKey = privateKeyPattern.exec(text)?.[0];
  const token = tokenPattern.exec(text)?.[0];
  const assignments = [...text.matchAll(assignmentPattern)]
    .filter(([, name]) => credentialName.test(name) || camelCaseCredentialName.test(name))
    .filter(match => {const name=match[1],value=(match[2] ?? match[3] ?? match[4]).trim();return !(name.toLowerCase()==="token" && /(?:^|\/)[^\s]+\.(?:png|jpg|jpeg|webp|gif|svg|avif)$/i.test(value));})
    .map(match => (match[2] ?? match[3] ?? match[4]).trim())
    .filter(value => value.length >= 4 && !placeholderPattern.test(value));
  if (file && (tokenPattern.test(file) || [privateKey, token, ...assignments].some(value => value && file?.includes(value)))) {
    file = undefined;
  }
  if (privateKey) report(secretRules.privateKey, origin, file, line);
  if (token) report(secretRules.token, origin, file, line);
  if (assignments.length) report(secretRules.assignment, origin, file, line);
}

async function scanWorkingTree(ctx: PluginContext, report: Reporter, limitations: Set<string>) {
  let entries = 0;
  let bytesRead = 0;

  async function walk(relativeDir: string): Promise<boolean> {
    const directory = await opendir(join(ctx.repo, relativeDir));
    for await (const entry of directory) {
      ctx.signal.throwIfAborted();
      if (++entries > MAX_ENTRIES || bytesRead >= MAX_TREE_BYTES) {
        limitations.add("The working-tree scan reached its file or byte limit.");
        return false;
      }
      const file = relativeDir ? `${relativeDir}/${entry.name}` : entry.name;
      if (entry.isDirectory() && !skippedDirectories.has(entry.name)) {
        try {
          if (!await walk(file)) return false;
        } catch {
          ctx.signal.throwIfAborted();
          limitations.add("Some working-tree directories could not be read.");
        }
      }
      if (!entry.isFile()) continue;

      try {
        const handle = await open(join(ctx.repo, file), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        try {
          const stat = await handle.stat();
          if (!stat.isFile()) continue;
          if (stat.size > MAX_FILE_BYTES) {
            limitations.add("Some working-tree files exceeded the per-file size limit.");
            continue;
          }
          const budget = Math.min(MAX_FILE_BYTES, MAX_TREE_BYTES - bytesRead);
          const buffer = Buffer.alloc(Math.min(stat.size + 1, budget));
          let offset = 0;
          while (offset < buffer.length) {
            const { bytesRead: chunk } = await handle.read(buffer, offset, buffer.length - offset, null);
            if (!chunk) break;
            offset += chunk;
          }
          bytesRead += offset;
          if (offset !== stat.size) {
            limitations.add("Some working-tree files changed during the scan or exceeded the remaining byte limit.");
          }
          const contents = buffer.subarray(0, offset);
          if (contents.includes(0)) continue;
          const text = contents.toString("utf8");
          if (text.includes("\uFFFD")) continue;
          for (const [line, textLine] of text.split("\n").entries()) {
            reportLine(textLine, "working tree", report, file, line + 1);
          }
        } finally {
          await handle.close();
        }
      } catch {
        limitations.add("Some working-tree files could not be read.");
      }
    }
    return true;
  }

  try {
    await walk("");
  } catch {
    ctx.signal.throwIfAborted();
    limitations.add("The working-tree root could not be read.");
  }
}

function patchPath(header: string): string | undefined {
  const match = /^(?:--- a\/|\+\+\+ b\/)([^\t]+)\t?$/.exec(header);
  return match?.[1];
}

function scanPatch(patch: string, report: Reporter) {
  let oldPath: string | undefined;
  let newPath: string | undefined;
  let inHunk = false;
  for (const line of patch.split("\n")) {
    if (line.startsWith("diff --git ")) {
      oldPath = undefined;
      newPath = undefined;
      inHunk = false;
    } else if (line.startsWith("@@ ")) {
      inHunk = true;
    } else if (!inHunk && line.startsWith("--- ")) {
      oldPath = patchPath(line);
    } else if (!inHunk && line.startsWith("+++ ")) {
      newPath = patchPath(line);
    } else if (inHunk && (line.startsWith("+") || line.startsWith("-"))) {
      const file = line.startsWith("+") ? newPath ?? oldPath : oldPath ?? newPath;
      reportLine(line.slice(1), "Git history", report, file);
    }
  }
}

async function scanHistory(ctx: PluginContext, report: Reporter, limitations: Set<string>) {
  const runGit = async (args: string[], timeoutMs: number) => {
    ctx.signal.throwIfAborted();
    // Git output stays in memory. Never include command output in logs or errors.
    const result = await ctx.run({ exe: "git", args: ["--no-pager", ...args], cwd: ctx.repo, timeoutMs });
    ctx.signal.throwIfAborted();
    return result;
  };
  try {
    const repo = await runGit(["rev-parse", "--is-inside-work-tree"], 5_000);
    if (repo.timedOut) {
      limitations.add("Git repository detection timed out.");
      return;
    }
    if (repo.code !== 0 || repo.stdout.trim() !== "true") {
      limitations.add("No readable Git checkout was found, so Git history was not scanned.");
      return;
    }
    const shallow = await runGit(["rev-parse", "--is-shallow-repository"], 5_000);
    if (shallow.code !== 0 || shallow.timedOut || shallow.stdout.trim() === "true") {
      limitations.add("Git history may be incomplete because the checkout is shallow or its depth could not be verified.");
    }
    const commits = await runGit([
      "rev-list", "--all", "--full-history", `--max-count=${MAX_HISTORY_COMMITS + 1}`, "--", "."
    ], 10_000);
    if (commits.code !== 0 || commits.timedOut) {
      limitations.add("Git history could not be enumerated.");
      return;
    }
    const hashes = commits.stdout.trim().split(/\s+/).filter(hash => /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(hash));
    if (!hashes.length) return;
    if (hashes.length > MAX_HISTORY_COMMITS) {
      limitations.add(`Git history was limited to the latest ${MAX_HISTORY_COMMITS} commits affecting the target.`);
    }
    for (let start = 0; start < Math.min(hashes.length, MAX_HISTORY_COMMITS); start += 20) {
      const batch = await runGit([
        "show", "--format=", "--root", "-m", "--no-renames", "--no-ext-diff", "--no-textconv",
        "--no-color", "--relative", "--src-prefix=a/", "--dst-prefix=b/", "--unified=0",
        "-G", historyFilter, ...hashes.slice(start, Math.min(start + 20, MAX_HISTORY_COMMITS)), "--", "."
      ], 15_000);
      if (batch.code !== 0 || batch.timedOut) {
        limitations.add("Some Git history patches exceeded command limits or could not be read.");
      } else {
        scanPatch(batch.stdout, report);
      }
    }
  } catch {
    ctx.signal.throwIfAborted();
    limitations.add("Git history could not be scanned.");
  }
}

const titles: Record<SecretRule, string> = {
  [secretRules.assignment]: "Possible hard-coded credential",
  [secretRules.token]: "Possible access token",
  [secretRules.privateKey]: "Possible private key"
};

export const secretsPlugin: Plugin = {
  manifest: {
    id: "secrets",
    name: "Secret exposure",
    version: "0.1.0",
    owner: "somya",
    description: "Report possible credentials in working files and Git history without exposing values.",
    requires: [],
    reportOnly: true
  },
  policy: secretsPolicy,
  async detect(ctx) {
    const findings = new Map<string, Finding>();
    const limitations = new Set<string>();
    const report: Reporter = (rule, origin, file, line) => {
      if (file && /[\x00-\x1f\x7f]/.test(file)) file = undefined;
      const id = findingId("secrets", rule, file, origin);
      if (findings.has(id)) return;
      findings.set(id, {
        id, scope: "secrets", rule, title: titles[rule], file, line,
        severity: "high", confidence: rule === secretRules.assignment ? 0.75 : 0.96,
        evidence: `A credential-like pattern was detected in the ${origin}. The value is redacted.`,
        recommendation: "If genuine, revoke and rotate this credential. Review affected history and move the replacement to your approved secrets store.",
        fixable: false, source: "static"
      });
    };
    await scanWorkingTree(ctx, report, limitations);
    await scanHistory(ctx, report, limitations);
    if (limitations.size) {
      const rule = secretRules.incomplete;
      const id = findingId("secrets", rule, undefined, "scan-coverage");
      findings.set(id, {
        id, scope: "secrets", rule, title: "Secret scan coverage was incomplete",
        severity: "low", confidence: 1,
        evidence: [...limitations].sort((left, right) => left.localeCompare(right)).join(" "),
        recommendation: "Review the scan limits and use a full checkout for complete history review.",
        fixable: false, source: "tool"
      });
    }
    return [...findings.values()].sort((a, b) => a.id.localeCompare(b.id));
  }
};

export default secretsPlugin;
