import path from "node:path";
import { mkdir,writeFile,realpath,readFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import {randomUUID} from "node:crypto";
import {fileURLToPath} from "node:url";
import type { Plugin,ProjectInfo,ScanReport,Command,CommandResult } from "./contract.ts";
import { CONTRACT_VERSION } from "./contract.ts";
import security from "./security/index.ts";import bugs from "./bugs/index.ts";import errorHandling from "./errorHandling/index.ts";
const plugins={security,bugs,errorHandling};
async function run(cmd:Command):Promise<CommandResult>{
 if(!["python","semgrep"].includes(cmd.exe))throw Error("Standalone runner only permits scanner executables");
 return new Promise(resolve=>execFile(cmd.exe,cmd.args,{cwd:cmd.cwd,timeout:cmd.timeoutMs||60000,maxBuffer:16*1024*1024,windowsHide:true},(err,stdout,stderr)=>resolve({code:err?typeof err.code==="number"?err.code:1:0,stdout,stderr:err?"Scanner command failed":stderr,timedOut:Boolean(err?.killed)})));
}
export async function scan(plugin:Plugin,repo:string,workDir:string,options:Record<string,unknown>={}){
 const startedAt=new Date().toISOString();const errors:string[]=[];let findings:ScanReport["findings"]=[];
 try{
 await mkdir(workDir,{recursive:true});const project:ProjectInfo={language:"other",hasTests:false};
 try {const pkg=JSON.parse(await readFile(path.join(repo,"package.json"),"utf8"));project.language="js";project.packageManager="npm";project.hasTests=Boolean(pkg.scripts?.test);if(project.hasTests)project.testCommand={exe:"npm",args:["test"]};}catch{}
 findings=await plugin.detect({repo,workDir,runId:path.basename(workDir),project,options,run,signal:new AbortController().signal,log:(level,msg)=>{if(level!=="info")errors.push(msg);}});
 }catch{errors.push("Scanner execution failed; no clean result can be inferred.");}
 const status=errors.some(e=>e.startsWith("Scanner execution failed"))?"failed":errors.some(e=>e.includes("native scan unsupported"))?"partial":errors.length?"partial":"completed";
 const report:ScanReport & {status:string}={contract:CONTRACT_VERSION,scope:plugin.manifest.id,pluginVersion:plugin.manifest.version,startedAt,finishedAt:new Date().toISOString(),findings,errors:[...new Set(errors)],status};
 return report;
}
export async function runCli(scope:keyof typeof plugins|"all",args:string[]){
 if(!args[0]){console.error("Usage: npm run scan -- [security|bugs|errorHandling|all] <checkout> [--no-semgrep]");process.exitCode=2;return;}
 const repo=await realpath(args[0]);const workDir=path.resolve("runs",randomUUID());const chosen=scope==="all"?Object.values(plugins):[plugins[scope]];
 if(chosen.some(p=>!p))throw Error("Unknown scope");
 await mkdir(path.join(workDir,"findings"),{recursive:true});
 const reports=[];
 for(const p of chosen){const r=await scan(p,repo,workDir,{semgrep:!args.includes("--no-semgrep")});reports.push(r);await writeFile(path.join(workDir,"findings",p.manifest.id+".json"),JSON.stringify(r,null,2));}
 console.log(JSON.stringify(scope==="all"?reports:reports[0],null,2));if(reports.some(r=>r.status==="failed"))process.exitCode=1;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await runCli((process.argv[2]||"all") as keyof typeof plugins|"all",process.argv.slice(3));
