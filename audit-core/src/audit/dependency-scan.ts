import {readFile,writeFile,mkdir,lstat} from "node:fs/promises";
import path from "node:path";
import {findingId,type Finding,type Severity} from "../plugins/contract.ts";
import {execute,npmCli} from "./broker.ts";
import {normalizeOsv} from "./external.ts";
import type {Inventory} from "./inventory.ts";
import type {ToolAvailability} from "./types.ts";
export async function dependencyScan(repo:string,workDir:string,inventory:Inventory,tools:ToolAvailability[],env:NodeJS.ProcessEnv,allowRegistry:boolean,signal:AbortSignal){
 const findings:Finding[]=[],limitations:string[]=[],calls:{tool:string;status:"passed"|"failed"|"blocked";durationMs:number}[]=[];
 let locks=0,packages=0,audited=0;const seen=new Set<string>();
 const units=[...inventory.units,...inventory.additionalLocks.map(lock=>({dir:path.posix.dirname(lock),manager:"other",lock}))];for(const unit of units){signal.throwIfAborted();if(!unit.lock){limitations.push("Dependency manifest without supported lockfile: "+(unit.dir||"."));continue;}
 if(seen.has(unit.lock))continue;seen.add(unit.lock);locks++;const lock=path.join(repo,unit.lock);
 try{if((await lstat(lock)).size>10*1024*1024){limitations.push("Lockfile exceeds scan limit.");continue;}
 if(unit.manager==="npm"){const parsed=JSON.parse(await readFile(lock,"utf8"));packages+=Object.keys(parsed.packages||parsed.dependencies||{}).length;}
 }catch{limitations.push("Lockfile could not be parsed: "+unit.lock);continue;}
 if(!allowRegistry){limitations.push("Advisory lookup disabled; lockfile inventory only.");continue;}
 const time=Date.now();
 // Only metadata is copied to the isolated audit directory. No project npmrc or credentials.
 if(unit.manager==="npm"){const cli=await npmCli();if(!cli){limitations.push("npm CLI unavailable.");continue;}
 const dir=path.join(workDir,"dep-"+locks);await mkdir(dir,{recursive:true});
 for(const f of ["package.json",path.basename(unit.lock)])await writeFile(path.join(dir,f),await readFile(path.join(repo,unit.dir,f)));
 const r=await execute(process.execPath,[cli,"audit","--json","--ignore-scripts","--registry=https://registry.npmjs.org","--offline=false","--no-fund"],dir,{...env,NPM_CONFIG_OFFLINE:"false"},60000,signal);
 try{const json=JSON.parse(r.stdout);if(r.timedOut||![0,1].includes(r.code)||json.error||json.auditReportVersion!==2||!json.vulnerabilities||typeof json.vulnerabilities!=="object"||Array.isArray(json.vulnerabilities))throw Error("incomplete");
 for(const [name,v] of Object.entries(json.vulnerabilities) as [string,any][]){const clean=name.replace(/[^\w@/.-]/g,"").slice(0,150);const severity:Severity=["critical","high","medium","low"].includes(v.severity)?v.severity:v.severity==="moderate"?"medium":"low";const rule="dependencies/npm-advisory";findings.push({id:findingId("dependencies",rule,unit.lock,clean),scope:"dependencies",rule,title:"Dependency advisory: "+clean,file:unit.lock,severity,confidence:1,evidence:"npm audit reported an advisory for the locked package.",recommendation:"Review advisory and update in a verified isolated branch.",fixable:false,source:"tool"});}
 audited++;calls.push({tool:"npm audit",status:"passed",durationMs:Date.now()-time});
 }catch{limitations.push("npm audit did not return verified advisory results: "+unit.lock);calls.push({tool:"npm audit",status:"failed",durationMs:Date.now()-time});}
 }else if(tools.some(t=>t.name==="osv-scanner"&&t.available)){const dir=path.join(workDir,"osv-"+locks);await mkdir(dir,{recursive:true});const local=path.join(dir,path.basename(unit.lock));await writeFile(local,await readFile(lock));const r=await execute("osv-scanner",["scan","source","--format=json","--lockfile="+local],dir,env,60000,signal);try{if(![0,1].includes(r.code)||r.timedOut)throw Error("failed");findings.push(...normalizeOsv(JSON.parse(r.stdout),unit.lock));audited++;calls.push({tool:"osv-scanner",status:"passed",durationMs:Date.now()-time});}catch{limitations.push("OSV did not return verified advisory results: "+unit.lock);calls.push({tool:"osv-scanner",status:"failed",durationMs:Date.now()-time});}}else{limitations.push("OSV-Scanner unavailable: "+unit.lock);calls.push({tool:"osv-scanner",status:"blocked",durationMs:Date.now()-time});}
 }
 return {findings,limitations:[...new Set(limitations)],calls,locks,packages,audited};
}
