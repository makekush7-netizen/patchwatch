import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,mkdir,writeFile,readFile,rm} from "node:fs/promises";
import os from "node:os";import path from "node:path";
import {inventory} from "../src/audit/inventory.ts";
import {audit} from "../src/audit/audit.ts";
import {TrustedLocalRunner} from "../src/audit/local-runner.ts";
import {normalizeGitleaks,normalizeOsv} from "../src/audit/external.ts";
import {plugins} from "../src/audit/registry.ts";
async function fixture(){
 const t=await mkdtemp(path.join(os.tmpdir(),"ns-audit-")),repo=path.join(t,"repo"),work=path.join(t,"work");await mkdir(path.join(repo,"frontend"),{recursive:true});await mkdir(work);
 await writeFile(path.join(repo,"package.json"),JSON.stringify({name:"fixture",version:"1.0.0",type:"module",scripts:{"test:local":"node test-local.js","test:remote":"node never.js"}}));
 await writeFile(path.join(repo,"package-lock.json"),JSON.stringify({name:"fixture",version:"1.0.0",lockfileVersion:3,packages:{"":{name:"fixture",version:"1.0.0"}}}));
 await writeFile(path.join(repo,"test-local.js"),"console.log('PASS unit');");
 await writeFile(path.join(repo,"app.js"),"function f(req){return JSON.parse(req.body)}");
 await writeFile(path.join(repo,"frontend","package.json"),JSON.stringify({name:"front",version:"1.0.0",scripts:{build:"node build.js"}}));
 await writeFile(path.join(repo,"frontend","build.js"),"const fs=require('node:fs');fs.mkdirSync('dist',{recursive:true});fs.writeFileSync('dist/big.js','x'.repeat(600000));");
 await writeFile(path.join(repo,"README.md"),"npm run test:local");return {t,repo,work};
}
test("inventory finds nested packages, named scripts, safe scan refuses unapproved execution",async()=>{const {t,repo,work}=await fixture();try{
 const i=await inventory(repo);assert.equal(i.units.length,2);assert.ok(i.units.flatMap(u=>u.tasks).some(t=>t.id===".:test:local"));assert.equal(plugins.length,9);
 let calls=0;const r=await audit(repo,{workDir:work,runner:{run:async()=>{calls++;throw Error("must not execute");}}});
 assert.equal(calls,0);assert.equal(r.scopes.length,9);assert.equal(r.scopes.find(s=>s.scope==="dependencies")?.status,"blocked");assert.equal(r.scopes.find(s=>s.scope==="tests")?.status,"blocked");assert.equal(r.releaseGate,"unverified");assert.equal(r.totals.autoFixEligible,0);
 }finally{await rm(t,{recursive:true,force:true});}});
test("real trusted local runner executes only approved scripts, catches fresh large bundle, no raw output",async()=>{const {t,repo,work}=await fixture();try{
 const before=await readFile(path.join(repo,"app.js"),"utf8");const r=await audit(repo,{workDir:work,approvedTasks:["frontend:build",".:test:local"],runner:new TrustedLocalRunner()});
 assert.equal(r.execution.find(x=>x.id==="frontend:build")?.state,"passed");assert.equal(r.execution.find(x=>x.id===".:test:local")?.state,"passed");assert.equal(r.execution.find(x=>x.id===".:test:remote")?.state,"blocked");
 assert.ok(r.scopes.find(s=>s.scope==="performance")?.findings.some(f=>f.rule==="performance/bundle-size"));assert.equal(await readFile(path.join(repo,"app.js"),"utf8"),before);
 assert.equal(r.releaseGate,"unverified");
 }finally{await rm(t,{recursive:true,force:true});}});
test("scanner normalizers never expose source or credential values, reject malformed advisory response",()=>{
 const g=normalizeGitleaks([{RuleID:"test",File:"a.js",StartLine:1,Secret:"DO_NOT_EXPOSE",Match:"DO_NOT_EXPOSE",Fingerprint:"fingerprint"}],process.cwd(),"tree");assert.equal(g.length,1);assert.ok(!JSON.stringify(g).includes("DO_NOT_EXPOSE"));
 const o=normalizeOsv({results:[{packages:[{package:{name:"lib"},vulnerabilities:[{id:"CVE-2025-1234",details:"DO_NOT_EXPOSE"}]}]}]},"requirements.txt");assert.equal(o.length,1);assert.ok(!JSON.stringify(o).includes("DO_NOT_EXPOSE"));assert.throws(()=>normalizeOsv({error:"network"},"requirements.txt"));
});
test("runner refuses synthetic clean release result on partial evidence",async()=>{const {t,repo,work}=await fixture();try{const r=await audit(repo,{workDir:work,approvedTasks:[".:test:local"],runner:{run:async task=>({id:task.id,kind:task.kind,state:"passed",mode:"clean-isolated",durationMs:1,reason:"mock runner",exitCode:0})}});assert.equal(r.scopes.find(s=>s.scope==="tests")?.status,"partial");assert.equal(r.releaseGate,"unverified");}finally{await rm(t,{recursive:true,force:true});}});
