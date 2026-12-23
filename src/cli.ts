import { scanSecurity } from "./agents/security/scanner.js";
import { triage } from "./agents/triage/triage.js";
const target = process.argv[2];
if (!target) {
  console.error("Usage: tsx src/cli.ts <owned-project-directory>");
  process.exitCode = 2;
} else {
  const findings = await scanSecurity(target);
  console.log(JSON.stringify({ findings, triage: triage(findings) }, null, 2));
}
