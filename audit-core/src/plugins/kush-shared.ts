import { readdir, readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import ts from "typescript";
import { fileURLToPath } from "node:url";
import { findingId, type Finding, type PluginContext, type ScopeId, type Severity } from "./contract.ts";

export type Owned = Extract<ScopeId,"security"|"bugs"|"errorHandling">;
type Rule = { scope: Owned; rule: string; title:string; severity:Severity; confidence:number; review?:boolean };
export const rules: Record<string,Rule> = {
 eval:{scope:"security",rule:"eval",title:"Dynamic evaluation of code",severity:"high",confidence:.95},
 exec:{scope:"security",rule:"shell-execution",title:"Potential shell command execution",severity:"high",confidence:.8},
 sql:{scope:"security",rule:"sql-construction",title:"SQL constructed dynamically; review parameterization",severity:"high",confidence:.8},
 cors:{scope:"security",rule:"wildcard-cors",title:"Permissive CORS configuration",severity:"medium",confidence:.9},
 auth:{scope:"security",rule:"admin-auth-review",title:"Administrative route: verify authentication and authorization",severity:"high",confidence:.65},
 debugger:{scope:"bugs",rule:"debugger-statement",title:"Debugger statement left in application code",severity:"low",confidence:1},
 equality:{scope:"bugs",rule:"self-comparison",title:"Expression compared with itself",severity:"medium",confidence:.85},
 mutable:{scope:"bugs",rule:"mutable-default",title:"Mutable Python default argument",severity:"medium",confidence:.95},
 syntax:{scope:"bugs",rule:"syntax-error",title:"Parser reported invalid source syntax",severity:"high",confidence:1},
 catch:{scope:"errorHandling",rule:"empty-catch",title:"Caught exception is silently discarded",severity:"medium",confidence:.95},
 json:{scope:"errorHandling",rule:"unguarded-json-parse",title:"JSON parsing outside a local try block; review error boundary",severity:"medium",confidence:.75},
 bare:{scope:"errorHandling",rule:"bare-except",title:"Bare Python exception handler",severity:"medium",confidence:.95},
 validation:{scope:"errorHandling",rule:"request-validation-review",title:"Request body read without a local validation guard; review schema or middleware",severity:"medium",confidence:.55},
 promise:{scope:"errorHandling",rule:"unhandled-promise",title:"Promise chain has no explicit rejection handler",severity:"medium",confidence:.65},
};
export function make(key:string,file:string,line:number,anchor:string,source:Finding["source"]="static"):Finding {
 const r=rules[key]; const rule=r.scope+"/"+r.rule;
 return {id:findingId(r.scope,rule,file,anchor),scope:r.scope,rule,title:r.title,file,line,severity:r.severity,confidence:r.confidence,
 evidence:r.title,recommendation:key==="debugger"?"Remove the debugger statement and run the existing tests.":"Review this location and apply a narrowly scoped, tested change.",fixable:key==="debugger",source};
}
const ignored=new Set(["node_modules","dist","build","coverage","runs","vendor","__pycache__",".venv","venv"]);
export async function sourceFiles(root:string, signal:AbortSignal):Promise<string[]> {
 const result:string[]=[]; const base=await realpath(root);
 async function walk(dir:string) { for(const e of await readdir(path.join(base,dir),{withFileTypes:true})) {signal.throwIfAborted();if(e.name.startsWith(".")||ignored.has(e.name)||e.isSymbolicLink())continue;
 const rel=path.posix.join(dir,e.name); if(e.isDirectory())await walk(rel);else if(e.isFile()&&/\.(?:[cm]?[jt]sx?|py)$/.test(rel)&&(await stat(path.join(base,rel))).size<=1_000_000)result.push(rel); }}
 await walk(""); return result.sort((left, right) => left.localeCompare(right));
}
export function jsFindings(file:string,contents:string):Finding[]{
 const source=ts.createSourceFile(file,contents,ts.ScriptTarget.Latest,true);
 const out:Finding[]=[]; const counts=new Map<string,number>();
 function walk(n:ts.Node,symbol:string,inTry:boolean):void {
 if(ts.isFunctionLike(n)){symbol=n.name?.getText(source)||symbol;inTry=false;}
 const add=(key:string)=>{const k=key+"|"+symbol+"|"+n.getText(source).replace(/\s+/g," ");const i=counts.get(k)||0;counts.set(k,i+1);out.push(make(key,file,source.getLineAndCharacterOfPosition(n.getStart(source)).line+1,k+"|"+i));};
 if(ts.isDebuggerStatement(n))add("debugger");
 if(ts.isPropertyAccessExpression(n)&&/^(?:req|request)\.body$/.test(n.getText(source)))add("validation");
 if(ts.isCatchClause(n)&&n.block.statements.length===0)add("catch");
 if(ts.isBinaryExpression(n)&&[ts.SyntaxKind.EqualsEqualsToken,ts.SyntaxKind.EqualsEqualsEqualsToken,ts.SyntaxKind.ExclamationEqualsEqualsToken,ts.SyntaxKind.ExclamationEqualsToken].includes(n.operatorToken.kind)&&ts.isIdentifier(n.left)&&n.left.getText(source)===n.right.getText(source))add("equality");
 if(ts.isCallExpression(n)){
 const name=n.expression.getText(source);
 if(name==="eval"||name==="Function")add("eval");
 if(/(?:^|\.)(?:exec|execSync)$/.test(name))add("exec");
 if(/(?:^|\.)(?:query|execute)$/.test(name)&&n.arguments.some(a=>ts.isTemplateExpression(a)||ts.isBinaryExpression(a)&&a.operatorToken.kind===ts.SyntaxKind.PlusToken))add("sql");
 if(name==="cors"&&n.arguments.some(a=>/origin\s*:\s*['"]\*['"]/.test(a.getText(source))))add("cors");
 if(/\.(?:get|post|put|delete|patch)$/.test(name)&&n.arguments[0]&&/^[`'"]\/admin(?:\/|[`'"])/.test(n.arguments[0].getText(source)))add("auth");
 if(name==="JSON.parse"&&!inTry)add("json");
 if(/^(?:req|request)\.json$/.test(name)&&!inTry)add("validation");
 if(ts.isExpressionStatement(n.parent)&&name.endsWith(".then"))add("promise");
 }
 if(ts.isNewExpression(n)&&n.expression.getText(source)==="Function")add("eval");
 if(ts.isTryStatement(n)){walk(n.tryBlock,symbol,true);if(n.catchClause)walk(n.catchClause,symbol,inTry);if(n.finallyBlock)walk(n.finallyBlock,symbol,inTry);return;}
 ts.forEachChild(n,c=>walk(c,symbol,inTry));
 }
 walk(source,"module",false);
 const diagnostics=(source as ts.SourceFile & {parseDiagnostics?:readonly ts.DiagnosticWithLocation[]}).parseDiagnostics||[];
 for(const [i,d] of diagnostics.entries())out.push(make("syntax",file,source.getLineAndCharacterOfPosition(d.start||0).line+1,"parse:"+d.code+":"+i));
 return out;
}
function safeFile(root:string,raw:unknown):string|undefined{
 if(typeof raw!=="string")return;const normalized=raw.replace(/\\/g,"/");const component=normalized.includes(":")&&!/^[A-Za-z]:\//.test(normalized)?normalized.slice(normalized.indexOf(":")+1):normalized;
 const rel=path.isAbsolute(component)?path.relative(root,component):component;const f=rel.replace(/\\/g,"/");if(!f||f.startsWith("/")||f.split("/").includes("..")||f.includes(":"))return;return f;
}
function extFinding(scope:Owned,provider:"semgrep"|"sonar",rawRule:unknown,file:string|undefined,line:number|undefined,anchor:string,severity:Severity):Finding{
 const code=String(rawRule??"unknown").replace(/[^a-zA-Z0-9_.:-]/g,"").slice(0,120)||"unknown";
 const rule=scope+"/"+provider+"/"+code,title=provider+" reported a "+scope+" issue ("+code+")";
 return {id:findingId(scope,rule,file,anchor),scope,rule,title,file,line,severity,confidence:.8,evidence:title,recommendation:"Review scanner finding in the original tool; validate before changing code.",fixable:false,source:provider==="sonar"?"sonar":"tool"};
}
export async function detectScope(scope:Owned,ctx:PluginContext):Promise<Finding[]>{
 const result:Finding[]=[];const files=await sourceFiles(ctx.repo,ctx.signal);
 for(const file of files.filter(f=>!f.endsWith(".py"))){ctx.signal.throwIfAborted();result.push(...jsFindings(file,await readFile(path.join(ctx.repo,file),"utf8")).filter(f=>f.scope===scope));}
 const py=files.some(f=>f.endsWith(".py"));
 if(py){try{
 const script=fileURLToPath(new URL("./kush-python.py",import.meta.url));
 const r=await ctx.run({exe:"python",args:[script,ctx.repo],cwd:ctx.workDir,timeoutMs:60000});
 if(r.code!==0||r.timedOut)throw Error("python scanner failed");
 const data=JSON.parse(r.stdout) as {findings:{key:string;file:string;line:number;anchor:string}[];skipped:number};
 for(const v of data.findings)if(rules[v.key]?.scope===scope){const f=safeFile(ctx.repo,v.file);if(f)result.push(make(v.key,f,v.line,v.anchor));}
 if(data.skipped)ctx.log("warn","Python scan incomplete: unreadable source files.");
 }catch{ctx.log("warn","Python AST scanner unavailable or failed.");}}
 if(!files.length)ctx.log("warn","No supported JS/TS/Python source files detected; native scan unsupported.");
 if(ctx.options.semgrep!==false){
 try{
 const cfg=typeof ctx.options.semgrepConfig==="string"?ctx.options.semgrepConfig:fileURLToPath(new URL("./kush-semgrep.json",import.meta.url));
 const r=await ctx.run({exe:"semgrep",args:["scan","--json","--metrics=off","--disable-version-check","--config",cfg,ctx.repo],cwd:ctx.workDir,timeoutMs:120000});
 if(r.code!==0||r.timedOut)throw Error("scanner failure");
 const data=JSON.parse(r.stdout);if(!Array.isArray(data.results))throw Error("invalid response");
 if(data.errors?.length)ctx.log("warn","Semgrep reported analysis errors; coverage may be incomplete.");
 for(const v of data.results){const s=v.extra?.metadata?.nightshift_scope;if(s!==scope)continue;const f=safeFile(ctx.repo,v.path);if(!f)continue;const a=v.extra?.fingerprint&&v.extra.fingerprint!=="requires login"?String(v.extra.fingerprint):String(v.check_id)+"|"+String(v.extra?.lines??"")+"|"+String(v.start?.col??0);
 result.push(extFinding(scope,"semgrep",v.check_id,f,v.start?.line,a,v.extra?.severity==="ERROR"?"high":"medium"));}
 }catch{ctx.log("warn","Semgrep unavailable or failed; native detector results only.");}}
 else ctx.log("warn","Semgrep disabled; external rule coverage omitted.");
 if(ctx.sonar&&(scope==="security"||scope==="bugs")){try{for(const v of await ctx.sonar.issues()){
 const type=String(v.type||"");const impacts=Array.isArray(v.impacts)?v.impacts:[];const isSecurity=type==="VULNERABILITY"||type==="SECURITY_HOTSPOT"||impacts.some((i:any)=>i.softwareQuality==="SECURITY");const isBug=type==="BUG"||impacts.some((i:any)=>i.softwareQuality==="RELIABILITY");
 if(scope==="security"?!isSecurity:!isBug)continue;const file=safeFile(ctx.repo,v.component);const sev=String(v.severity);result.push(extFinding(scope,"sonar",v.rule,file,typeof v.line==="number"?v.line:undefined,String(v.key??v.rule),["BLOCKER","CRITICAL"].includes(sev)?"high":"medium"));
 }}catch{ctx.log("warn","Sonar issues could not be retrieved.");}}
 if(scope==="security"||scope==="bugs"){if(!ctx.sonar)ctx.log("warn","Sonar not connected; Sonar coverage omitted.");}
 if(scope==="bugs"){const summary=ctx.options.testResult as {status?:unknown}|undefined;if(summary?.status==="failed"){const rule="bugs/test-failure";result.push({id:findingId("bugs",rule,undefined,"suite"),scope:"bugs",rule,title:"Isolated project test run failed",severity:"high",confidence:1,evidence:"The shared test runner reported a failed suite.",recommendation:"Review failed tests in the protected runner logs.",fixable:false,source:"test-run"});}else if(summary?.status!=="passed")ctx.log("warn","No verified isolated test result supplied; runtime bug checks omitted.");}
 return [...new Map(result.map(f=>[f.id,f])).values()].sort((a,b)=>a.id.localeCompare(b.id));
}
