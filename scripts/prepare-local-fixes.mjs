// Prepare deterministic proposals for the bundled fixtures only.
// No remote operations or model calls occur.
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import path from "node:path";
const run = promisify(execFile);
const root = fileURLToPath(new URL("../", import.meta.url));
const output = path.join(root, "runs", "candidates-" + randomUUID());
await mkdir(output, { recursive: true });
const proposals = [
  { app: "inventory-app", file: "src/pricing.ts",
    before: "sum + item.price, 0", after: "sum + item.price * item.quantity, 0",
    comment: "// Planted bug: quantity is ignored.\n",
    test: "tests/pricing.test.mjs", reason: "Include quantity in subtotal." },
  { app: "fulfillment-app", file: "src/dispatch.ts",
    before: "order?.id ?? 0", after: 'order?.id ?? ""',
    comment: "// Planted bug: the fallback has the wrong type.\n",
    test: "tests/dispatch.test.mjs", reason: "Return a string for a missing order." }
];
const results = [];
for (const proposal of proposals) {
  const destination = path.join(output, proposal.app);
  await cp(path.join(root, "fixtures", proposal.app), destination, { recursive: true });
  const file = path.join(destination, proposal.file);
  const source = await readFile(file, "utf8");
  if (source.split(proposal.before).length !== 2) throw new Error("Unexpected fixture content");
  await writeFile(file, source.replace(proposal.before, proposal.after).replace(proposal.comment, ""));
  await run(process.execPath, ["--test", proposal.test], { cwd: destination, timeout: 60000 });
  await run(process.execPath, [path.join(root, "node_modules/typescript/bin/tsc"), "--noEmit"],
    { cwd: destination, timeout: 60000 });
  results.push({ app: proposal.app, file: proposal.file, reason: proposal.reason,
    tests: "passed", typecheck: "passed", sonar: "pending", published: false });
}
await writeFile(path.join(output, "proposals.json"), JSON.stringify(results, null, 2) + "\n");
console.log(JSON.stringify({ directory: output, results }, null, 2));
