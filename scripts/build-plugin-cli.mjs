import { writeFile } from "node:fs/promises";

const entry = 'import plugin from "./index.js";\nimport { cli } from "../shared.js";\nawait cli(plugin);\n';
for (const name of ["dependencies", "docs", "performance"]) {
  await writeFile(new URL(`../dist/plugins/${name}/cli.js`, import.meta.url), entry);
}
