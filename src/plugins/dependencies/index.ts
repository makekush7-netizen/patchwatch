import type {Plugin,PluginContext, Severity} from "../contract.js";
import {finding,read} from "../shared.js";
import policy from "./policy.js";
interface Advisory {name:string;severity:Severity|"moderate"|"info";isDirect:boolean;fixAvailable:boolean|{name:string;version:string;isSemVerMajor:boolean}}
async function audit(ctx:PluginContext,root:string){
 const result=await ctx.run({exe:"npm",args:["audit","--json","--ignore-scripts"],cwd:root,timeoutMs:90000});
 const data=JSON.parse(result.stdout);
 if(result.timedOut||![0,1].includes(result.code)||data.error||data.auditReportVersion!==2||!data.vulnerabilities||typeof data.vulnerabilities!=="object")throw Error("Incomplete npm audit");
 return data.vulnerabilities as Record<string,Advisory>;
}
const numeric=(v:string)=>/^([0-9]+)\.([0-9]+)\.([0-9]+)$/.exec(v)?.slice(1).map(Number);
async function collect(ctx:PluginContext){
 const issues=await audit(ctx,ctx.repo), lock=JSON.parse(await read(ctx.repo,"package-lock.json"));
 return Object.entries(issues).map(([name,a])=>{
 const fix=typeof a.fixAvailable==="object"?a.fixAvailable:null;
 const current=numeric(lock.packages?.["node_modules/"+name]?.version||""),next=numeric(fix?.version||"");
 const safe=!!(a.isDirect&&fix&&fix.name===name&&!fix.isSemVerMajor&&current&&next&&next[0]===current[0]&&(next[1]>current[1]||next[1]===current[1]&&next[2]>current[2]));
 const f=finding("dependencies",safe?policy.autoFixRules[0]:policy.reviewRules[0],"package-lock.json",name,"Advisory for "+name,safe);
 return {f:{...f,severity:a.severity==="moderate"?"medium" as const:a.severity==="info"?"low" as const:a.severity,source:"tool" as const},name,version:fix?.version};
 });}
const plugin:Plugin={manifest:{id:"dependencies",owner:"sachin",name:"Dependency audit",description:"Check npm lockfile against registry advisories",requires:[],reportOnly:false,version:"1.0.0"},policy,
 async detect(ctx){return (await collect(ctx)).map(x=>x.f)},
 async plan(f,ctx){const row=(await collect(ctx)).find(x=>x.f.id===f.id&&x.f.fixable);
 if(!row||!ctx.project.hasTests||!ctx.project.testCommand||!ctx.project.buildCommand)return null;
 return {findingId:f.id,risk:"safe",allowedFiles:["package.json","package-lock.json"],instruction:"Update "+row.name+" to "+row.version+" and synchronize its npm lockfile."}},
 async verify(f,ctx,workspace){const before=await collect(ctx),after=await collect({...ctx,repo:workspace});
 const target=before.find(x=>x.f.id===f.id&&x.f.fixable);
 const manifest=JSON.parse(await read(workspace,"package.json"));
 const locked=JSON.parse(await read(workspace,"package-lock.json"));
 const retained=!!target && ["dependencies","devDependencies","optionalDependencies"].some(group=>Object.hasOwn(manifest[group]||{},target.name)) &&
   locked.packages?.["node_modules/"+target.name]?.version===target.version;
 const checks=[{name:"planned version",passed:retained,detail:"Direct package remains declared and locked at the planned version"},{name:"audit improvement",passed:!!target&&!after.some(x=>x.name===target.name)&&after.every(x=>before.some(b=>b.name===x.name&&b.f.severity===x.f.severity)),detail:"Target advisory removed without new or changed advisory severities"}];
 for(const [name,cmd] of [["build",ctx.project.buildCommand],["tests",ctx.project.testCommand]] as const){const r=cmd&&await ctx.run({...cmd,cwd:workspace});checks.push({name,passed:!!r&&!r.timedOut&&r.code===0,detail:"Project "+name+" command"});}
 return {passed:checks.every(x=>x.passed),checks};}};
export default plugin;
