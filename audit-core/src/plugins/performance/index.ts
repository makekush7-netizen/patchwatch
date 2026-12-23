import ts from "typescript";
import path from "node:path";
import { stat,readdir } from "node:fs/promises";
import {finding,read,sources} from "../shared.ts";
import policy from "./policy.ts";
import type {Plugin,PluginContext,Finding,Command} from "../contract.ts";
// Coverage and the benchmark command come from the orchestrator's frozen options.
function benchmark(ctx:PluginContext,file:string):Command|undefined {
 const covered=ctx.options.coveredFiles, cmd=ctx.options.benchmark as Command|undefined;
 if(ctx.project.hasTests&&ctx.project.testCommand&&Array.isArray(covered)&&covered.includes(file)&&cmd?.exe&&Array.isArray(cmd.args))return cmd;
}
async function median(ctx:PluginContext,cmd:Command,cwd:string){
 const values:number[]=[];
 for(let i=0;i<5;i++){ctx.signal.throwIfAborted();const r=await ctx.run({...cmd,cwd});const n=Number(r.stdout.trim());
 if(r.code!==0||r.timedOut||!Number.isFinite(n)||n<=0)throw Error("Benchmark must return a positive elapsed time");values.push(n)}
 return values.sort((a,b)=>a-b)[2];
}
const plugin:Plugin={manifest:{id:"performance",owner:"sachin",name:"Performance",version:"1.0.0",description:"Locate expensive patterns and measure proposed optimizations",requires:["tests"],reportOnly:false,options:{minGainPercent:{type:"number",default:10,description:"Minimum median elapsed time reduction in percent"}}},policy,
 async detect(ctx){const result=new Map<string,Finding>(), bodies=new Set<string>();
 for(const file of await sources(ctx.repo)){ctx.signal.throwIfAborted();const source=ts.createSourceFile(file,await read(ctx.repo,file),ts.ScriptTarget.Latest,true);
 function walk(n:ts.Node,depth:number,symbol:string){
 if(ts.isFunctionLike(n)){depth=0;symbol=n.name?.getText(source)||symbol;}
 function add(rule:string,title:string){const f=finding("performance","performance/"+rule,file,symbol+"|"+n.getText(source).replace(/\s+/g," "),title,rule==="nested-loop"&&!!benchmark(ctx,file));f.line=source.getLineAndCharacterOfPosition(n.getStart(source)).line+1;result.set(f.id,f)}
 const loop=ts.isIterationStatement(n,false);
 if(loop&&depth)add("nested-loop","Nested loop requires measurement");
 if(depth&&ts.isCallExpression(n)&&ts.isPropertyAccessExpression(n.expression)&&["query","findMany","findUnique"].includes(n.expression.name.text))add("query-loop","Database call inside a loop");
 if(ts.isFunctionDeclaration(n)&&n.body){const body=n.body.getText(source).replace(/\s+/g," ");if(body.length>=80){if(bodies.has(body))add("duplicate-function","Repeated function body");bodies.add(body)}}
 ts.forEachChild(n,c=>walk(c,depth+Number(loop),symbol));
 }walk(source,0,"module");}
 const dist=path.join(ctx.repo,"dist");
 for(const ent of await readdir(dist,{withFileTypes:true}).catch((e:NodeJS.ErrnoException)=>{if(e.code==="ENOENT")return [];throw e})){
 if(ent.isFile()&&ent.name.endsWith(".js")&&(await stat(path.join(dist,ent.name))).size>Number(ctx.options.bundleBytes??512000)){const f=finding("performance","performance/bundle-size","dist/"+ent.name,"size","JavaScript bundle exceeds byte budget",false);result.set(f.id,f)}}
 return [...result.values()]},
 async plan(f,ctx){if(!f.file||!benchmark(ctx,f.file)||!(await plugin.detect(ctx)).some(x=>x.id===f.id&&x.file===f.file&&x.fixable))return null;
 return {findingId:f.id,risk:"safe",allowedFiles:[f.file],instruction:"Reduce repeated work in the reported loop while preserving ordering and duplicate handling."}},
 async verify(f,ctx,workspace){const cmd=benchmark(ctx,f.file||""),threshold=Number(ctx.options.minGainPercent??10);
 if(!cmd||f.rule!==policy.autoFixRules[0]||!(threshold>0&&threshold<100))return {passed:false,checks:[{name:"benchmark eligibility",passed:false,detail:"Coverage, benchmark or threshold missing"}]};
 const before=await median(ctx,cmd,ctx.repo),after=await median(ctx,cmd,workspace),gain=100*(before-after)/before;
 const t=await ctx.run({...ctx.project.testCommand!,cwd:workspace});
 const checks=[{name:"tests",passed:t.code===0&&!t.timedOut,detail:"Candidate behavior tests"},{name:"median benchmark",passed:gain>=threshold,detail:JSON.stringify({before,after,gain,threshold})}];
 return {passed:checks.every(c=>c.passed),checks}}};
export default plugin;
