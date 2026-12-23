import {test} from "node:test";import assert from "node:assert/strict";import {cp,mkdtemp,readFile,rename,writeFile,mkdir,rm} from "node:fs/promises";import os from "node:os";import path from "node:path";import {scan} from "../src/plugins/kush-cli.ts";import {detectScope} from "../src/plugins/kush-shared.ts";import type {PluginContext,ScopeId} from "../src/plugins/contract.ts";
import security from "../src/plugins/security/index.ts";import bugs from "../src/plugins/bugs/index.ts";import errorHandling from "../src/plugins/errorHandling/index.ts";
const plugins=[security,bugs,errorHandling];const fixture=path.resolve("fixtures");
test("native JS and Python fixture detection, stable IDs, redacted evidence, no target modifications",async()=>{
 const tmp=await mkdtemp(path.join(os.tmpdir(),"nightshift-"));try{
 const expected=JSON.parse(await readFile(path.join(fixture,"expected.json"),"utf8"));
 const sample=path.join(tmp,"fixture");
 const work=path.join(tmp,"work");
 await cp(fixture,sample,{recursive:true});
 for(const name of ["express/server.ts","python/flask_app.py"])
   await rename(path.join(sample,name+".fixture"),path.join(sample,name));
 const before=await Promise.all(["express/server.ts","python/app.py"].map(f=>readFile(path.join(sample,f),"utf8")));
 for(const p of plugins){const a=await scan(p,sample,work,{semgrep:false});const b=await scan(p,sample,work,{semgrep:false});assert.equal(a.status,"partial");assert.deepEqual(a.findings.map(f=>f.id),b.findings.map(f=>f.id));for(const rule of expected[p.manifest.id])assert.ok(a.findings.some(f=>f.rule===rule),rule);assert.ok(a.findings.some(f=>f.file?.endsWith(".py")));assert.ok(!JSON.stringify(a).includes("SELECT * FROM"));}
 assert.deepEqual(await Promise.all(["express/server.ts","python/app.py"].map(f=>readFile(path.join(sample,f),"utf8"))),before);
 }finally{await rm(tmp,{recursive:true,force:true});}
});
test("external adapters normalize findings and report incomplete scan",async()=>{
 const tmp=await mkdtemp(path.join(os.tmpdir(),"nightshift-"));try{
 const warnings:string[]=[];const ctx:PluginContext={repo:tmp,workDir:tmp,runId:"mock",project:{language:"other",hasTests:false},options:{},signal:new AbortController().signal,log:(l,m)=>warnings.push(m),run:async()=>({code:0,stdout:JSON.stringify({results:[{check_id:"custom.go",path:"main.go",start:{line:4,col:1},extra:{severity:"ERROR",metadata:{nightshift_scope:"security"},fingerprint:"stable",message:"secret-value"}}],errors:[]}),stderr:"",timedOut:false}),sonar:{issues:async()=>[{key:"sonar-key",rule:"java:S123",component:"project:Main.java",line:2,type:"VULNERABILITY",message:"secret-value"}]}};
 const findings=await detectScope("security",ctx);assert.equal(findings.length,2);assert.equal(findings.some(f=>f.source==="sonar"),true);assert.ok(!JSON.stringify(findings).includes("secret-value"));assert.ok(warnings.some(w=>w.includes("unsupported")));
 }finally{await rm(tmp,{recursive:true,force:true});}
});
test("safe plan requires tests and verify rejects unrelated modifications",async()=>{
 const tmp=await mkdtemp(path.join(os.tmpdir(),"nightshift-"));try{
 const repo=path.join(tmp,"original"),fixed=path.join(tmp,"fixed");await mkdir(repo);await mkdir(fixed);await writeFile(path.join(repo,"app.js"),"debugger;\nconst x=1;\n");
 const ctx:PluginContext={repo,workDir:tmp,runId:"mock",project:{language:"js",hasTests:true,testCommand:{exe:"npm",args:["test"]}},options:{semgrep:false},signal:new AbortController().signal,log:()=>{},run:async()=>({code:1,stdout:"",stderr:"",timedOut:false})};
 const [f]=await bugs.detect(ctx);assert.ok(await bugs.plan!(f,ctx));assert.equal(await bugs.plan!(f,{...ctx,project:{language:"js",hasTests:false}}),null);
 await writeFile(path.join(fixed,"app.js"),"\nconst x=1;\n");assert.equal((await bugs.verify!(f,ctx,fixed)).passed,true);
 await writeFile(path.join(fixed,"app.js"),"\nconst x=2;\n");assert.equal((await bugs.verify!(f,ctx,fixed)).passed,false);
 }finally{await rm(tmp,{recursive:true,force:true});}
});
