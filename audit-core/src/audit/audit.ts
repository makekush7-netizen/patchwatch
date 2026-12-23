import {mkdir,writeFile,realpath,lstat} from "node:fs/promises";
import path from "node:path";
import {randomUUID} from "node:crypto";
import {inventory} from "./inventory.ts";
import {discoverTools,scannerBroker,initEnv,execute} from "./broker.ts";
import {plugins} from "./registry.ts";
import {dependencyScan} from "./dependency-scan.ts";
import {scanGitleaks} from "./external.ts";
import {probeProject} from "../plugins/project-probe.ts";
import {findingId,type Finding,type ScopeId,type PluginContext} from "../plugins/contract.ts";
import type {AuditOptions,AuditReport,ExecutionEvidence,ScopeReceipt,State} from "./types.ts";
const info=(scope:ScopeId,rule:string,title:string,file:string|undefined,anchor:string,severity:Finding["severity"]="medium",confidence=1):Finding=>({id:findingId(scope,scope+"/"+rule,file,anchor),scope,rule:scope+"/"+rule,title,file,severity,confidence,evidence:title,recommendation:"Review evidence and verify with the shared gate before making changes.",fixable:false,source:"tool"});
const safeFile=(f:string|undefined)=>!f||(!path.isAbsolute(f)&&!f.includes(":")&&!f.split(/[\\/]/).includes(".."));
export async function audit(repoPath:string,options:AuditOptions):Promise<AuditReport>{
 const startedAt=new Date().toISOString(),runId=randomUUID(),repo=await realpath(repoPath);const desired=path.resolve(options.workDir);const first=path.relative(repo,desired);if(!path.isAbsolute(first)&&first!==".."&&!first.startsWith(".."+path.sep))throw Error("Audit scratch must not be inside target repository.");await mkdir(desired,{recursive:true});const workDir=await realpath(desired);
 const rel=path.relative(repo,workDir);if(!path.isAbsolute(rel)&&rel!==".."&&!rel.startsWith(".."+path.sep))throw Error("Audit scratch must not be inside target repository.");
 const signal=options.signal||new AbortController().signal;const env=await initEnv(workDir);const tools=await discoverTools(workDir,signal);const available=new Set(tools.filter(t=>t.available).map(t=>t.name));
 const inv=await inventory(repo,signal);const project=await probeProject(repo,signal).catch(()=>({language:"other" as const,hasTests:false}));
 const git=(args:string[])=>execute("git",["-c","safe.directory="+repo.replaceAll("\\","/"),...args],repo,env,10000,signal);
 const initial=available.has("git")?await git(["status","--porcelain","--untracked-files=normal"]):null;const head=initial?.code===0?await git(["rev-parse","HEAD"]):null;
 const execution:ExecutionEvidence[]=[];const tasks=inv.units.flatMap(u=>u.tasks);
 for(const id of options.approvedTasks||[])if(!tasks.some(t=>t.id===id))throw Error("Approved task ID not present in inventory.");
 for(const task of tasks){
 if(!options.approvedTasks?.includes(task.id)){execution.push({id:task.id,kind:task.kind,state:"blocked",mode:"none",durationMs:0,reason:task.placeholder?"Placeholder command.":"Task execution not approved."});continue;}
 if(!options.runner){execution.push({id:task.id,kind:task.kind,state:"blocked",mode:"none",durationMs:0,reason:"No isolated execution runner configured."});continue;}
 try{const e=await options.runner.run(task,repo,workDir,signal);if(e.id!==task.id||e.kind!==task.kind||!["passed","failed","blocked"].includes(e.state)||!Number.isFinite(e.durationMs)||e.durationMs<0||(e.state==="passed"&&(e.exitCode!==0||!["installed-copy","clean-isolated"].includes(e.mode))))throw Error("Invalid execution receipt");execution.push(e);}catch{execution.push({id:task.id,kind:task.kind,state:"blocked",mode:"none",durationMs:0,reason:"Execution runner failed."});}
 }
 const actualTests=execution.filter(x=>x.kind==="test"&&x.state!=="blocked");const testResult=actualTests.some(x=>x.state==="failed")?{status:"failed"}:actualTests.length?{status:"passed"}:undefined;
 const scopes:ScopeReceipt[]=[];const broker=options.toolRunner||scannerBroker(repo,workDir,tools,signal,env);const langs=Object.keys(inv.languages);
 for(const plugin of plugins){signal.throwIfAborted();
 const scope=plugin.manifest.id,time=Date.now(),limitations:string[]=[...inv.limits],toolCalls:ScopeReceipt["toolCalls"]=[];let status:State="completed",findings:Finding[]=[];let method="native static rules";
 const run:PluginContext["run"]=async cmd=>{const time=Date.now();const r=await broker(cmd);toolCalls.push({tool:cmd.exe,status:r.code===125||r.code===127?"blocked":r.code===0?"passed":"failed",durationMs:Date.now()-time});return r;};
 const ctx:PluginContext={repo,workDir,runId,project:{...project,hasTests:inv.units.some(u=>u.testFiles>0||u.tasks.some(t=>t.kind==="test"&&!t.placeholder))},options:{testResult},signal,run,sonar:options.sonar,log:(level,msg)=>{if(level!=="info")limitations.push(msg);}};
 try{
 if(scope==="build"||scope==="tests"){
 method="manifest discovery + explicit execution receipts";const kind=scope==="build"?"build":"test";const candidates=tasks.filter(t=>t.kind===kind);const receipts=execution.filter(x=>x.kind===kind);const ran=receipts.filter(x=>x.state!=="blocked");
 if(!candidates.length){status="partial";findings.push(info(scope,"no-command","No "+kind+" command discovered",undefined,"missing"));limitations.push("No runnable "+kind+" command was found; not evidence that the application is broken.");}
 else{
 for(const r of receipts.filter(x=>x.state==="failed"))findings.push(info(scope,"execution-failed","Approved "+kind+" task failed: "+r.id,undefined,r.id,"high"));
 if(ran.length===0){status="blocked";limitations.push("All discovered "+kind+" tasks were unapproved or blocked.");}
 else if(ran.length<receipts.length||ran.some(x=>x.mode!=="clean-isolated")){status="partial";limitations.push("Some tasks remain unverified, or used installed dependencies instead of a clean install.");}
 if(kind==="test"){limitations.push("Passing named tests do not establish coverage of main user flows.");if(!candidates.some(t=>t.script==="test"||t.script==="pytest"))findings.push(info(scope,"no-default-test","Named test scripts present but no default test command",undefined,"default-test","low"));}
 }
 }else if(scope==="dependencies"){
 method="lockfile inventory + advisory lookup";const result=await dependencyScan(repo,workDir,inv,tools,env,!!options.allowRegistry,signal);findings=result.findings;limitations.push(...result.limitations);toolCalls.push(...result.calls);
 if(result.locks===0){status="not-applicable";limitations.push("No supported lockfile discovered.");}else if(!result.audited)status="blocked";else if(result.audited<result.locks)status="partial";
 limitations.push("Inventory: "+result.locks+" lockfile(s), "+result.packages+" npm lock entries, "+result.audited+" verified advisory lookup(s).");
 }else{
 findings=await plugin.detect(ctx);
 if(scope==="secrets"){
 method="working tree + Git history pattern scan";
 const incomplete=findings.filter(f=>f.rule==="secrets/incomplete-scan");limitations.push(...incomplete.map(f=>f.evidence));findings=findings.filter(f=>f.rule!=="secrets/incomplete-scan");
 if(!available.has("gitleaks"))limitations.push("Gitleaks unavailable; native credential patterns only.");else {const g=await scanGitleaks(repo,workDir,env,signal);findings.push(...g.findings);limitations.push(...g.limitations);toolCalls.push(...g.calls);}
 // Classify ignored local dotenv separately from tracked or historical exposure. Never inspect or expose values here.
 for(const f of findings){if(f.file&&/^\.env(?:\.|$)/.test(path.posix.basename(f.file))&&f.evidence.includes("working tree")){
 const tracked=await git(["ls-files","--",f.file]);const ignored=await git(["check-ignore","--",f.file]);if(tracked.code===0&&!tracked.stdout.trim()&&ignored.code===0){f.title="Credential-like value in ignored local environment file";f.evidence="Local ignored file; not evidence of committed exposure.";f.severity="low";f.confidence=.8;f.recommendation="Keep it ignored; check history separately and rotate only if exposed.";}
 }}
 }else if(scope==="security"||scope==="bugs"||scope==="errorHandling"){
 method="TypeScript and Python AST + optional Semgrep"+(scope!=="errorHandling"?" / Sonar":"");
 if(langs.some(l=>!["js","ts","python"].includes(l)))limitations.push("Native analysis does not cover all discovered languages.");
 if(scope==="bugs"&&actualTests.length<execution.filter(x=>x.kind==="test").length)limitations.push("Only approved test subset executed; behavior coverage incomplete.");
 }else if(scope==="performance"){
 method="static patterns + measured build artifact sizes";const bundles=execution.filter(x=>x.kind==="build"&&x.state==="passed").flatMap(x=>x.bundles||[]);
 for(const b of bundles.filter(b=>b.bytes>500000))findings.push(info(scope,"bundle-size","Fresh build JS chunk exceeds 500 kB: "+Math.round(b.bytes/1000)+" kB",b.file,b.file,"medium"));
 if(!bundles.length)limitations.push("No fresh build artifacts measured.");limitations.push("No runtime benchmark was executed; static patterns are review hints.");
 }else if(scope==="docs"){method="README and environment-template checks";if(inv.units.some(x=>x.language==="python"))limitations.push("Existing documentation plugin checks Node environment references; Python-specific checks limited.");}
 }
 }catch{status="failed";limitations.push("Plugin failed; no clean result can be inferred.");}
 if(status==="completed"&&limitations.length)status="partial";
 // No auto-fix is considered eligible in an audit without the shared verification gate.
 findings=[...new Map(findings.filter(f=>f.scope===scope&&safeFile(f.file)&&/^[a-f0-9]{16}$/.test(f.id)).map(f=>[f.id,f])).values()].sort((a,b)=>a.id.localeCompare(b.id));
 const receipt:ScopeReceipt={scope,status,findings,limitations:[...new Set(limitations)],durationMs:Date.now()-time,toolCalls,coverage:{languages:langs.filter(l=>scope==="performance"||scope==="docs"?["js","ts"].includes(l):scope==="security"||scope==="bugs"||scope==="errorHandling"?["js","ts","python"].includes(l):true),method}};
 scopes.push(receipt);await writeFile(path.join(workDir,scope+".json"),JSON.stringify(receipt,null,2));
 }
 const end=initial?.code===0?await git(["status","--porcelain","--untracked-files=normal"]):null;const endHead=head?.code===0?await git(["rev-parse","HEAD"]):null;
 const targetsUnchanged=initial?.code===0&&end?.code===0&&head?.code===0&&endHead?.code===0?initial.stdout===end.stdout&&head.stdout===endHead.stdout:null;
 const byStatus:Record<State,number>={completed:0,partial:0,blocked:0,failed:0,"not-applicable":0};for(const s of scopes)byStatus[s.status]++;
 const count=scopes.reduce((s,x)=>s+x.findings.length,0);
 const report:AuditReport={schema:"nightshift.audit.v2",runId,project:path.basename(repo),startedAt,finishedAt:new Date().toISOString(),inventory:{units:inv.units,languages:inv.languages,additionalLocks:inv.additionalLocks,limits:inv.limits},tools:[...tools,{name:"sonar",available:!!options.sonar}],execution,scopes,totals:{findings:count,byStatus,review:count,autoFixEligible:0},targetUnchanged:targetsUnchanged,releaseGate:"unverified"};
 await writeFile(path.join(workDir,"audit.json"),JSON.stringify(report,null,2));return report;
}
