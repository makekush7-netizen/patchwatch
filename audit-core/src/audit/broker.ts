import {spawn} from "node:child_process";
import {access,mkdir,realpath,stat,writeFile} from "node:fs/promises";
import {constants} from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import type {Command,CommandResult} from "../plugins/contract.ts";
import type {ToolAvailability} from "./types.ts";
export const absent:CommandResult={code:125,stdout:"",stderr:"Blocked or unavailable",timedOut:false};
const isWindows = process.platform === "win32";
const runnerDirectories = (process.env.PATH ?? process.env.Path ?? "").split(path.delimiter).filter(path.isAbsolute);
const systemDirectories = isWindows ? "C:\\Windows\\System32;C:\\Windows;C:\\Program Files\\nodejs" : "/usr/local/bin:/usr/bin:/bin";
export function minimalEnv(workDir:string):NodeJS.ProcessEnv{return {SystemRoot:process.env.SystemRoot,WINDIR:process.env.WINDIR,COMSPEC:process.env.COMSPEC,PATH:systemDirectories,TEMP:workDir,TMP:workDir,HOME:workDir,USERPROFILE:workDir,CI:"true",GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:path.join(workDir,"empty-gitconfig"),GIT_OPTIONAL_LOCKS:"0",GIT_TERMINAL_PROMPT:"0",NPM_CONFIG_CACHE:path.join(workDir,"npm-cache"),NPM_CONFIG_USERCONFIG:path.join(workDir,"empty-npmrc"),NPM_CONFIG_GLOBALCONFIG:path.join(workDir,"empty-global-npmrc"),NPM_CONFIG_OFFLINE:"true",PYTHONDONTWRITEBYTECODE:"1"};}
export async function initEnv(dir:string){await mkdir(dir,{recursive:true});await writeFile(path.join(dir,"empty-gitconfig"),"");await writeFile(path.join(dir,"empty-npmrc"),"");await writeFile(path.join(dir,"empty-global-npmrc"),"");return minimalEnv(dir);}
function within(root: string, candidate: string): boolean {
 const relative = path.relative(root, candidate);
 return !path.isAbsolute(relative) && relative.split(path.sep)[0] !== "..";
}
async function runnerExecutable(exe: string, cwd: string, scratch: string): Promise<string | undefined> {
 if (exe === process.execPath) return exe;
 if (!/^[a-z][a-z0-9-]*$/i.test(exe)) return undefined;
 const roots = await Promise.all([cwd, scratch].map(dir => realpath(dir).catch(() => path.resolve(dir))));
 const name = isWindows ? exe + ".exe" : exe;
 for (const directory of runnerDirectories) {
  try {
   const candidate = await realpath(path.join(directory, name));
   if (roots.some(root => within(root, candidate)) || !(await stat(candidate)).isFile()) continue;
   await access(candidate, constants.X_OK);
   return candidate;
  } catch { /* Try the next runner directory. */ }
 }
}
export async function execute(exe:string,args:string[],cwd:string,env:NodeJS.ProcessEnv,timeoutMs=30000,signal?:AbortSignal):Promise<CommandResult>{
 if(signal?.aborted)return absent;
 const executable=await runnerExecutable(exe,cwd,env.HOME ?? cwd);
 if(!executable)return absent;
 return new Promise(resolve=>{
 if(signal?.aborted){resolve(absent);return;}
 let complete=false,timedOut=false,tooLarge=false,bytes=0;const out:Buffer[]=[],err:Buffer[]=[];
 let child;try{child=spawn(executable,args,{cwd,env,shell:false,windowsHide:true,detached:process.platform!=="win32",stdio:["ignore","pipe","pipe"]});}catch{resolve(absent);return;}
 const stop=()=>{if(!child.pid)return;try{if(process.platform==="win32"){const killer=spawn("C:\\Windows\\System32\\taskkill.exe",["/PID",String(child.pid),"/T","/F"],{windowsHide:true,stdio:"ignore"});killer.on("error",()=>{});killer.unref();child.kill();}else process.kill(-child.pid,"SIGKILL");}catch{}};
 const timer=setTimeout(()=>{timedOut=true;stop()},Math.min(Math.max(timeoutMs,100),600000));const abort=()=>stop();signal?.addEventListener("abort",abort,{once:true});
 const collect=(list:Buffer[],b:Buffer)=>{bytes+=b.length;if(bytes>24*1024*1024){tooLarge=true;stop();}else list.push(b);};
 child.stdout!.on("data",(b:Buffer)=>collect(out,b));child.stderr!.on("data",(b:Buffer)=>collect(err,b));
 const finish=(code:number)=>{if(complete)return;complete=true;clearTimeout(timer);signal?.removeEventListener("abort",abort);resolve({code:tooLarge||signal?.aborted?125:code,stdout:tooLarge?"":Buffer.concat(out).toString("utf8"),stderr:tooLarge?"":Buffer.concat(err).toString("utf8"),timedOut});};
 child.on("error",()=>finish(127));child.on("close",code=>finish(code??125));
 });
}
export async function discoverTools(workDir:string,signal:AbortSignal):Promise<ToolAvailability[]>{
 const env=await initEnv(workDir);const specs=[["git",["--version"]],["python",["--version"]],["semgrep",["--version"]],["gitleaks",["version"]],["osv-scanner",["--version"]],["ruff",["--version"]]] as const;
 const results=await Promise.all(specs.map(async ([name,args])=>{const r=await execute(name,[...args],workDir,env,5000,signal);return {name,available:r.code===0}}));
 return [...results,{name:"typescript",available:true},{name:"npm",available:!!await npmCli()}];
}
export async function npmCli():Promise<string|undefined>{
 const candidates=[path.join(path.dirname(process.execPath),"node_modules","npm","bin","npm-cli.js"),path.resolve(path.dirname(process.execPath),"../lib/node_modules/npm/bin/npm-cli.js")];
 for(const c of candidates)try{return await realpath(c);}catch{}return undefined;
}
export function scannerBroker(repo:string,workDir:string,tools:ToolAvailability[],signal:AbortSignal,env:NodeJS.ProcessEnv){
 const available=new Set(tools.filter(t=>t.available).map(t=>t.name));const py=fileURLToPath(new URL("../plugins/kush-python.py",import.meta.url));const cfg=fileURLToPath(new URL("../plugins/kush-semgrep.json",import.meta.url));
 return async (cmd:Command):Promise<CommandResult>=>{
 if(!available.has(cmd.exe))return absent;const args=cmd.args;
 if(cmd.exe==="git"&&args[0]==="--no-pager"&&["rev-parse","rev-list","show"].includes(args[1]))return execute("git",["-c","safe.directory="+repo.replaceAll("\\","/"),...args],repo,env,cmd.timeoutMs,signal);
 if(cmd.exe==="python"&&args[0]===py&&args[1]===repo)return execute("python",args,workDir,env,cmd.timeoutMs,signal);
 if(cmd.exe==="semgrep"&&args[0]==="scan"&&args.includes(cfg)&&args.at(-1)===repo)return execute("semgrep",args,workDir,{...env,SEMGREP_SEND_METRICS:"off"},cmd.timeoutMs,signal);
 return absent;
 };
}
