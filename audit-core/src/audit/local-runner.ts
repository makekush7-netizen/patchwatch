import {cp,lstat,mkdir,readdir,readFile,realpath,stat} from "node:fs/promises";
import path from "node:path";
import {execute,initEnv,npmCli} from "./broker.ts";
import type {Task} from "./inventory.ts";
import type {ExecutionEvidence} from "./types.ts";
function inside(root:string,p:string){const r=path.relative(root,p);return !path.isAbsolute(r)&&r!==".."&&!r.startsWith(".."+path.sep)}
const exclude=new Set([".git",".env","node_modules","dist","build","coverage","runs","venv",".venv","__pycache__",".npmrc",".yarnrc",".pypirc",".aws"]);
const excluded=(base:string)=>exclude.has(base)||/^\.env(?:\.|$)/.test(base)||/\.(?:pem|pfx|key|log|p12)$/i.test(base);
async function copied(src:string,dst:string,signal:AbortSignal,env:NodeJS.ProcessEnv){
 if(process.platform==="win32"){
 await mkdir(dst,{recursive:true});
 const r=await execute("robocopy",[src,dst,"/E","/XJ","/R:0","/W:0","/MT:16","/NFL","/NDL","/NJH","/NJS","/NP"],dst,env,180000,signal);
 if(r.code>=8||r.timedOut)throw Error("Dependency copy failed");
 }else await cp(src,dst,{recursive:true,filter:async p=>!(await lstat(p)).isSymbolicLink()});
}
export async function bundleStats(root:string,signal:AbortSignal):Promise<{file:string;bytes:number}[]>{
 const out:{file:string;bytes:number}[]=[];let count=0;
 async function walk(dir:string,inDist:boolean,depth:number){if(depth>20||count>40000)return;for(const e of await readdir(path.join(root,dir),{withFileTypes:true})){signal.throwIfAborted();if(++count>40000)return;if(e.isSymbolicLink()||e.name.startsWith(".")||["node_modules","venv","coverage","runs"].includes(e.name))continue;const f=path.posix.join(dir,e.name);const d=inDist||["dist","build","out"].includes(e.name);if(e.isDirectory())await walk(f,d,depth+1);else if(inDist&&e.isFile()&&/\.[cm]?js$/.test(f))out.push({file:f,bytes:(await stat(path.join(root,f))).size});}}
 await walk("",false,0);return out.sort((a,b)=>b.bytes-a.bytes||a.file.localeCompare(b.file));
}
/** Explicitly approved owned repositories only; not a security boundary. Production agents must use a real isolated runner. */
export class TrustedLocalRunner{
 private scratch?:string;
 async run(task:Task,repo:string,workDir:string,signal:AbortSignal):Promise<ExecutionEvidence>{
 const start=Date.now();const result=(state:ExecutionEvidence["state"],reason:string,extra:Partial<ExecutionEvidence>={}):ExecutionEvidence=>({id:task.id,kind:task.kind,state,durationMs:Date.now()-start,mode:state==="blocked"?"none":"installed-copy",reason,...extra});
 if(task.placeholder)return result("blocked","Placeholder test/build command.");
 if(!["npm","pip"].includes(task.manager))return result("blocked","Package manager needs a dedicated isolated runner.");
 try{
 const env=await initEnv(workDir);
 // A unique copy per task avoids a build modifying a later test's baseline.
 const holder=path.join(workDir,"task-"+Buffer.from(task.id).toString("hex").slice(0,150)+"-"+Date.now());const dst=path.join(holder,"checkout");
 await mkdir(holder,{recursive:true});
 await cp(repo,dst,{recursive:true,filter:async p=>{signal.throwIfAborted();if(p===repo)return true;const s=await lstat(p);return !s.isSymbolicLink()&&!excluded(path.basename(p));}});
 if(!inside(dst,path.join(dst,task.unit)))return result("blocked","Invalid project unit.");
 const cwd=path.join(dst,task.unit);
 let exe:string,args:string[];
 if(task.manager==="npm"){
 const cli=await npmCli();if(!cli)return result("blocked","npm CLI unavailable.");
 const manifest=JSON.parse(await readFile(path.join(cwd,"package.json"),"utf8"));if(typeof manifest.scripts?.[task.script]!=="string")return result("blocked","Task no longer matches manifest.");
 // Use local already-installed dependencies, not a clean install. Copy only if present.
 for(const dir of new Set(["",task.unit,...(Array.isArray(manifest.workspaces)?manifest.workspaces.filter((x:unknown)=>typeof x==="string"&&!String(x).includes("*")):[])])){
 if(typeof dir!=="string"||!inside(repo,path.join(repo,dir)))continue;
 const from=path.join(repo,dir,"node_modules"),to=path.join(dst,dir,"node_modules");
 try{const existing=await lstat(from).catch(e=>{if(e.code==="ENOENT")return null;throw e;});if(existing?.isDirectory())await copied(from,to,signal,env);}catch{return result("blocked","Existing dependencies could not be copied.");}}
 // Root workspace packages may nest their dependencies. Discover the actual static workspace dirs.
 if(task.unit===""&&Array.isArray(manifest.workspaces))for(const w of manifest.workspaces){if(typeof w!=="string"||w.includes("*")||!inside(repo,path.join(repo,w)))continue;const from=path.join(repo,w,"node_modules"),to=path.join(dst,w,"node_modules");try{if((await lstat(from)).isDirectory()&&!(await lstat(to).catch(()=>null)))await copied(from,to,signal,env);}catch{}}
 if(!await lstat(path.join(dst,"node_modules")).catch(()=>null)&&!await lstat(path.join(cwd,"node_modules")).catch(()=>null)){
 const needs=Object.keys({...manifest.dependencies,...manifest.devDependencies}).length;if(needs)return result("blocked","No installed dependency tree; clean isolated install required.");}
 exe=process.execPath;args=[cli,"--ignore-scripts","run",task.script];
 }else{exe="python";args=["-m","pytest","-q","-p","no:cacheprovider"];}
 const r=await execute(exe,args,cwd,{...env,TEMP:holder,TMP:holder},180000,signal);
 if(r.code===127||r.code===125||r.timedOut)return result("blocked","Task could not complete in the runner.",{exitCode:r.code});
 if(r.code!==0 && /double-loading config|ENOENT|not recognized as an internal|cannot find module|module not found|no module named|could not find (?:a )?script|missing script/i.test(r.stderr)) return result("blocked","Runner prerequisites or configuration unavailable; not a confirmed project defect.",{exitCode:r.code});
 const extra:Partial<ExecutionEvidence>={exitCode:r.code};
 if(task.kind==="build"&&r.code===0)extra.bundles=await bundleStats(dst,signal);
 if(task.kind==="test"&&r.code===0){const count=r.stdout.split(/\r?\n/).filter(x=>/^PASS\s+[A-Za-z0-9_-]+$/.test(x)).length;if(count)extra.cases=count;}
 return result(r.code===0?"passed":"failed",r.code===0?"Approved task exited successfully in a disposable copy with existing dependencies.":"Approved task exited nonzero in disposable copy.",extra);
 }catch{return result("blocked","Could not prepare or execute isolated-copy task.");}
 }
}
