import path from "node:path";
import {mkdir,writeFile} from "node:fs/promises";
import {findingId,type Finding} from "../plugins/contract.ts";
import {execute} from "./broker.ts";
export function normalizeGitleaks(raw:unknown,repo:string,origin:"tree"|"history"):Finding[]{
 if(!Array.isArray(raw))throw Error("Invalid scanner report");
 return raw.flatMap((r:any)=>{if(typeof r.RuleID!=="string"||typeof r.File!=="string")return [];
 let file=path.isAbsolute(r.File)?path.relative(repo,r.File):r.File;file=file.replace(/\\/g,"/");if(!file||file.split("/").includes("..")||file.includes(":")||/[\x00-\x1f]/.test(file))return [];
 // Fingerprint and line numbers aren't used as raw evidence; key is hashed, secret/match never emitted.
 const rule="secrets/gitleaks/"+r.RuleID.replace(/[^a-zA-Z0-9_.-]/g,"").slice(0,100);
 const anchor=origin+"|"+String(r.Commit||"")+"|"+String(r.RuleID);
 return [{id:findingId("secrets",rule,file,anchor),scope:"secrets" as const,rule,title:"Gitleaks credential pattern",file,line:Number.isInteger(r.StartLine)?r.StartLine:undefined,severity:"high" as const,confidence:.95,evidence:"Gitleaks matched a credential pattern in "+origin+". Value redacted.",recommendation:"If genuine, revoke and rotate; review tracked/history exposure.",fixable:false,source:"tool" as const}];});
}
export async function scanGitleaks(repo:string,workDir:string,env:NodeJS.ProcessEnv,signal:AbortSignal){
 const dir=path.join(workDir,"gitleaks");await mkdir(dir,{recursive:true});const cfg=path.join(dir,"trusted.toml");await writeFile(cfg,"[extend]\nuseDefault = true\n");
 const findings:Finding[]=[],limitations:string[]=[],calls:{tool:string;status:"passed"|"failed"|"blocked";durationMs:number}[]=[];
 for(const mode of ["dir","git"] as const){const time=Date.now();const r=await execute("gitleaks",[mode,"--config",cfg,"--redact=100","--no-banner","--report-format=json","--report-path=-",repo],dir,env,120000,signal);
 try{if(![0,1].includes(r.code)||r.timedOut)throw Error("failed");const json=JSON.parse(r.stdout);findings.push(...normalizeGitleaks(json??[],repo,mode==="dir"?"tree":"history"));calls.push({tool:"gitleaks/"+mode,status:"passed",durationMs:Date.now()-time});}catch{limitations.push("Gitleaks "+mode+" scan unavailable or invalid.");calls.push({tool:"gitleaks/"+mode,status:"failed",durationMs:Date.now()-time});}}
 return {findings,limitations,calls};
}
export function normalizeOsv(raw:unknown,lock:string):Finding[]{
 const data=raw as {results?:unknown[]};if(!data||!Array.isArray(data.results))throw Error("Invalid OSV output");
 const out:Finding[]=[];for(const result of data.results as any[]){if(!Array.isArray(result.packages))throw Error("Invalid OSV packages");for(const p of result.packages){if(!p?.package?.name||!Array.isArray(p.vulnerabilities))continue;const name=String(p.package.name).replace(/[^\w@/.-]/g,"").slice(0,150);for(const v of p.vulnerabilities){const id=String(v.id||"").replace(/[^\w.-]/g,"").slice(0,100);if(!id)continue;const rule="dependencies/osv-advisory";out.push({id:findingId("dependencies",rule,lock,name+"|"+id),scope:"dependencies",rule,title:"OSV advisory "+id+" for "+name,file:lock,severity:"medium",confidence:1,evidence:"OSV reported a vulnerability for the locked dependency; severity requires advisory review.",recommendation:"Review affected version and advisory, then update with tests and shared gate.",fixable:false,source:"tool"});}}}return out;
}
