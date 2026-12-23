import path from "node:path";
import {randomUUID} from "node:crypto";
import {audit} from "./audit.ts";
import {inventory} from "./inventory.ts";
import {TrustedLocalRunner} from "./local-runner.ts";
const args=process.argv.slice(2),repo=args[0];
if(!repo||repo.startsWith("--")){console.error("Usage: npm run audit -- <repo> [--list-tasks] [--approve <task-id>] [--trusted-local] [--allow-registry]");process.exit(2);}
const approved:string[]=[];for(let i=1;i<args.length;i++){if(args[i]==="--approve"){if(!args[i+1]||args[i+1].startsWith("--"))throw Error("Missing task ID");approved.push(args[++i]);}else if(!["--list-tasks","--trusted-local","--allow-registry"].includes(args[i]))throw Error("Unknown flag");}
if(args.includes("--list-tasks")){const i=await inventory(repo);console.log(JSON.stringify({units:i.units,languages:i.languages,limits:i.limits},null,2));}
else {
 if(approved.length&&!args.includes("--trusted-local"))throw Error("Explicit --trusted-local required for approved tasks; only use for owned trusted code.");
 const workDir=path.resolve("runs","audit-"+randomUUID());
 const r=await audit(repo,{workDir,approvedTasks:approved,runner:args.includes("--trusted-local")?new TrustedLocalRunner():undefined,allowRegistry:args.includes("--allow-registry")});
 console.log(JSON.stringify({report:path.join(workDir,"audit.json"),project:r.project,tools:r.tools,execution:r.execution.map(({bundles,...e})=>({...e,bundleCount:bundles?.length||0})),scopes:r.scopes.map(s=>({scope:s.scope,status:s.status,count:s.findings.length,limitations:s.limitations})),totals:r.totals,targetUnchanged:r.targetUnchanged,releaseGate:r.releaseGate},null,2));if(r.scopes.some(s=>s.status==="failed"))process.exitCode=1;
}
