import { readFile, readdir, realpath, stat, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { CONTRACT_VERSION, findingId, type Finding, type Plugin, type PluginContext, type ScopeId, type ScanReport } from "./contract.js";
export async function read(root:string,file:string) {
  const resolved=await realpath(path.join(root,file));
  if (!resolved.startsWith(await realpath(root)+path.sep)) throw Error("File outside checkout");
  return readFile(resolved,"utf8");
}
export async function optional(root:string,file:string) {
  try {return await read(root,file)} catch(e){if ((e as NodeJS.ErrnoException).code==="ENOENT") return ""; throw e}
}
export async function sources(root:string,dir=""):Promise<string[]> {
  const files:string[]=[];
  for(const ent of await readdir(path.join(root,dir),{withFileTypes:true})) {
    if(ent.name.startsWith(".") || ["node_modules","dist","coverage","build","runs"].includes(ent.name))continue;
    const f=path.posix.join(dir,ent.name);
    if(ent.isDirectory())files.push(...await sources(root,f));
    if(ent.isFile() && /\.[cm]?[jt]sx?$/.test(f) && (await stat(path.join(root,f))).size<1000000) files.push(f);
  }
  return files.sort((left, right) => left.localeCompare(right));
}
export function finding(scope:ScopeId,rule:string,file:string,anchor:string,title:string,fixable:boolean):Finding {
  return {id:findingId(scope,rule,file,anchor),scope,rule,file,title,evidence:title,recommendation:"Review "+title.toLowerCase(),severity:"low",confidence:1,fixable,source:"static"};
}
export async function cli(plugin:Plugin) {
  const startedAt=new Date().toISOString(), findings:Finding[]=[],errors:string[]=[];
  const runId=process.env.NIGHT_SHIFT_RUN_ID || crypto.randomUUID();
  if(!/^[\w-]+$/.test(runId))throw Error("Invalid run ID");
  const workDir=path.resolve("runs",runId);
  try {
    if(!process.argv[2]) throw Error("Specify a checkout directory");
    const repo=await realpath(process.argv[2]);
    const pkg=JSON.parse(await optional(repo,"package.json") || "{}");
    const ctx:PluginContext={repo,workDir,runId,options:{},signal:new AbortController().signal,log:()=>{},
      project:{language:"js",packageManager:"npm",hasTests:Boolean(pkg.scripts?.test),
      testCommand:pkg.scripts?.test?{exe:"npm",args:["test"]}:undefined,
      buildCommand:pkg.scripts?.build?{exe:"npm",args:["run","build"]}:undefined},
      run:async cmd=>{
        try {const r=await promisify(execFile)(cmd.exe,cmd.args,{cwd:cmd.cwd||repo,timeout:cmd.timeoutMs||60000,maxBuffer:16*1024*1024});return {...r,code:0,timedOut:false}}
        catch(e){const r=e as {code?:number;stdout?:string;killed?:boolean};return {code:Number(r.code)||1,stdout:r.stdout||"",stderr:"Command failed",timedOut:!!r.killed}}
      }};
    findings.push(...await plugin.detect(ctx));
  }catch {errors.push("Scan failed. Check the target, required files and tool availability.");process.exitCode=1}
  const report:ScanReport={contract:CONTRACT_VERSION,scope:plugin.manifest.id,pluginVersion:plugin.manifest.version,startedAt,finishedAt:new Date().toISOString(),findings,errors};
  await mkdir(path.join(workDir,"findings"),{recursive:true});
  const json=JSON.stringify(report,null,2)+"\n";
  await writeFile(path.join(workDir,"findings",plugin.manifest.id+".json"),json);process.stdout.write(json);
}
