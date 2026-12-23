import type { Plugin } from "../contract.ts";
import { detectScope, jsFindings } from "../kush-shared.ts";
import { policy } from "./policy.ts";
import {readFile} from "node:fs/promises";import path from "node:path";
const plugin:Plugin={manifest:{id:"bugs",owner:"kush",name:"Bugs",description:"Local syntax analysis plus optional external scanner findings; conservative verification",version:"1.0.0",requires:["tests"],reportOnly:false},policy,
 async detect(ctx){return detectScope("bugs",ctx);},
 async plan(f,ctx){
 if(!f.file||!f.fixable||f.rule!=="bugs/debugger-statement"||!ctx.project.hasTests||!ctx.project.testCommand)return null;
 if(!(await detectScope("bugs",ctx)).some(a=>a.id===f.id&&a.file===f.file))return null;
 return {findingId:f.id,risk:"safe",instruction:"Remove only the reported debugger statement. Preserve all behavior, tests and other statements.",allowedFiles:[f.file],maxChangedLines:2};
 },
 async verify(f,ctx,workspace){
 if(!f.file||f.rule!=="bugs/debugger-statement"||!ctx.project.hasTests||!ctx.project.testCommand)return {passed:false,checks:[{name:"eligibility",passed:false,detail:"Unsupported verification"}]};
 const before=await readFile(path.join(ctx.repo,f.file),"utf8"),after=await readFile(path.join(workspace,f.file),"utf8");
 const ts=await import("typescript");const source=ts.createSourceFile(f.file,before,ts.ScriptTarget.Latest,true);const candidates:string[]=[];
 function walk(n:import("typescript").Node){if(ts.isDebuggerStatement(n))candidates.push(before.slice(0,n.getStart(source))+before.slice(n.end));ts.forEachChild(n,walk);}walk(source);
 const count=(s:string)=>jsFindings(f.file!,s).filter(x=>x.rule===f.rule).length;
 const passed=candidates.includes(after)&&count(after)===count(before)-1;
 return {passed,checks:[{name:"exact debugger removal",passed,detail:"Candidate must differ only by one debugger statement; core gate separately runs tests and Sonar."}]};
 }
};
export default plugin;
