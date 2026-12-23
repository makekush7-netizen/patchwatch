import path from "node:path";
import {randomUUID} from "node:crypto";
import {audit} from "./audit.ts";
import type {ScopeId} from "../plugins/contract.ts";
export async function runScopeCli(scope:ScopeId,args=process.argv.slice(2)){
 const repo=args[0];if(!repo||repo.startsWith("--")){console.error("Usage: node --experimental-strip-types src/plugins/"+scope+"/cli.ts <repo>");process.exitCode=2;return;}
 const r=await audit(repo,{workDir:path.resolve("runs","scope-"+scope+"-"+randomUUID())});console.log(JSON.stringify(r.scopes.find(s=>s.scope===scope),null,2));
}
