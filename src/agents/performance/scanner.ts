import ts from "typescript";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import type { Finding } from "../../types/findings.js";
const ignored = new Set([".git", "node_modules", "dist", "coverage", ".next", ".scannerwork"]);
export async function scanPerformance(root: string): Promise<Finding[]> {
  const findings: Finding[] = [];
  async function visit(dir: string) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (ignored.has(entry.name) || entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { await visit(full); continue; }
      if (!/\.[cm]?[jt]s$/.test(entry.name) || (await stat(full)).size > 1024 * 1024) continue;
      const source = ts.createSourceFile(full, await readFile(full, "utf8"), ts.ScriptTarget.Latest, true);
      function walk(node: ts.Node, inLoop: boolean) {
        const loop = ts.isForStatement(node) || ts.isForOfStatement(node) || ts.isForInStatement(node) ||
          ts.isWhileStatement(node) || ts.isDoStatement(node);
        if (loop && inLoop) {
          const file = path.relative(root, full).split(path.sep).join("/");
          const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
          const id = createHash("sha256").update(JSON.stringify([file, line, "nested-loop"])).digest("hex").slice(0, 16);
          findings.push({ id, type: "performance", rule: "nested-loop", title: "Review nested loop",
            file, line, severity: "low", confidence: 0.5,
            evidence: "A loop appears inside another loop.",
            recommendation: "Measure runtime on representative inputs before changing the algorithm." });
        }
        ts.forEachChild(node, child => walk(child, inLoop || loop));
      }
      walk(source, false);
    }
  }
  await visit(path.resolve(root));
  return findings;
}
