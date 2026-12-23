import test from "node:test";
import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {readFile,writeFile,mkdtemp,cp,rm} from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import performance from "../dist/plugins/performance/index.js";
import dependencies from "../dist/plugins/dependencies/index.js";
import docs from "../dist/plugins/docs/index.js";
const run=async c=>{try{return {...await promisify(execFile)(c.exe,c.args,{cwd:c.cwd}),code:0,timedOut:false}}catch{return {code:1,stdout:"",stderr:"",timedOut:false}}};
for(const plugin of [performance,dependencies,docs])test(plugin.manifest.id+" fixture and verifier",async()=>{
 const scope=plugin.manifest.id,fixture=path.resolve("src/plugins",scope,"fixtures"),repo=path.join(fixture,"repo"),dest=await mkdtemp(path.join(os.tmpdir(),"scope-"));
 try{
 await cp(repo,dest,{recursive:true});
 const cmd={exe:process.execPath,args:["check.mjs"]};
 const ctx={repo,workDir:dest,runId:"check",project:{hasTests:true,testCommand:cmd,buildCommand:cmd},options:{},signal:new AbortController().signal,run,log(){}};
 if(scope==="dependencies"){
 await writeFile(path.join(dest,"package-lock.json"),JSON.stringify({lockfileVersion:3,packages:{"node_modules/example-package":{version:"1.0.1"}}}));
 await writeFile(path.join(dest,"package.json"),JSON.stringify({dependencies:{"example-package":"1.0.1"}}));
 const audit=await readFile(path.join(fixture,"audit.json"),"utf8");
 ctx.run=async c=>c.args[0]==="audit"?{code:c.cwd===repo?1:0,timedOut:false,stdout:c.cwd===repo?audit:'{"auditReportVersion":2,"vulnerabilities":{}}',stderr:""}:{code:0,timedOut:false,stdout:"",stderr:""};
 }
 const findings=await plugin.detect(ctx),expected=JSON.parse(await readFile(path.join(fixture,"expected.json"),"utf8"));
 assert.deepEqual(findings.map(x=>x.rule).sort(),expected.sort());
 assert.deepEqual(await plugin.detect(ctx),findings);
 if(scope==="performance"){
 assert.equal(await plugin.plan(findings[0],ctx),null);
 ctx.options={coveredFiles:["lookup.js"],benchmark:{exe:process.execPath,args:["bench.mjs"]}};
 await writeFile(path.join(dest,"lookup.js"),"export function count(rows,keys){const n=new Map();for(const k of keys)n.set(k,(n.get(k)||0)+1);return rows.reduce((s,k)=>s+(n.get(k)||0),0)}");
 }
 if(scope==="docs"){await writeFile(path.join(dest,"README.md"),"# Demo\nRun npm start.\n");await writeFile(path.join(dest,".env.example"),"APP_PORT=\n");}
 for(const f of findings){assert.ok((await plugin.plan(f,ctx))?.allowedFiles.length);const v=await plugin.verify(f,ctx,dest);assert.ok(v.passed,JSON.stringify(v));if(scope==="performance")console.log(v.checks[1].detail);}
 if(scope==="dependencies"){const previous=ctx.run;ctx.run=async c=>{const r=await previous(c);return {...r,stdout:r.stdout.replace("1.0.1","2.0.0")}};const [major]=await plugin.detect(ctx);assert.equal(major.fixable,false);assert.equal(await plugin.plan(major,ctx),null);}
 }finally{await rm(dest,{recursive:true,force:true})}
});
