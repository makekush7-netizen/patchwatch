import ts from "typescript";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import type { Finding } from "../../types/findings.js";
const ignored = new Set([".git", "node_modules", "dist", "coverage", ".next", ".scannerwork"]);
export async function scanSecurity(projectPath: string): Promise<Finding[]> {
  const root = path.resolve(projectPath);
  const findings: Finding[] = [];
  async function visit(dir: string) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (ignored.has(entry.name) || entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { await visit(full); continue; }
      if (!/\.[cm]?[jt]s$/.test(entry.name) || (await stat(full)).size > 1024 * 1024) continue;
      const source = ts.createSourceFile(full, await readFile(full, "utf8"), ts.ScriptTarget.Latest, true);
      function report(node: ts.Node, rule: string, title: string) {
        const file = path.relative(root, full).split(path.sep).join("/");
        const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
        const id = createHash("sha256").update(JSON.stringify([file, line, rule])).digest("hex").slice(0, 16);
        findings.push({ id, type: "security", rule, title, file, line, severity: "high", confidence: 0.7,
          evidence: "Static pattern matched " + rule + ".",
          recommendation: "Review the surrounding code and remove the unsafe pattern if confirmed." });
      }
      function walk(node: ts.Node) {
        if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "eval")
          report(node, "security/dynamic-evaluation", "Dynamic evaluation");
        if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "Function")
          report(node, "security/function-constructor", "Dynamic function constructor");
        if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) &&
            /(?:api_?key|secret|password|token)$/i.test(node.name.text) &&
            node.initializer && ts.isStringLiteral(node.initializer) && node.initializer.text.length >= 8)
          report(node, "security/possible-hardcoded-secret", "Possible hardcoded credential");
        ts.forEachChild(node, walk);
      }
      walk(source);
    }
  }
  await visit(root);
  return findings;
}
