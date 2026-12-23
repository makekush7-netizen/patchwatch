import { finding,optional,sources,read } from "../shared.js";
import type { Plugin } from "../contract.js";
import policy from "./policy.js";
const plugin:Plugin={manifest:{id:"docs",name:"Project documentation",owner:"sachin",version:"1.0.0",description:"Check setup and environment documentation",requires:[],reportOnly:false},policy,
async detect(ctx){
 const readme=await optional(ctx.repo,"README.md"), env=await optional(ctx.repo,".env.example");
 const results=[];
 const pkg=JSON.parse(await optional(ctx.repo,"package.json")||"{}");
 const scripts=Object.keys(pkg.scripts||{}).filter(s=>["start","dev","build","test"].includes(s));
 if(!readme.trim())results.push(finding("docs","docs/missing-readme","README.md","readme","README is missing or empty",true));
 else if(scripts.length && !scripts.some(s=>new RegExp("\\bnpm (?:run )?"+s+"\\b").test(readme)))results.push(finding("docs","docs/run-instructions","README.md","scripts","README lacks an available npm command",true));
 const keys=new Set<string>();
 for(const f of await sources(ctx.repo)){ctx.signal.throwIfAborted();for(const m of (await read(ctx.repo,f)).matchAll(/\bprocess\.env\.([A-Z][A-Z0-9_]*)\b/g))keys.add(m[1]);}
 if([...keys].some(k=>!new RegExp("^"+k+"=","m").test(env)))results.push(finding("docs","docs/missing-env-example",".env.example","environment","Environment template omits referenced variables",true));
 return results;
},async plan(f,ctx){if(!(await plugin.detect(ctx)).some(x=>x.id===f.id&&x.file===f.file))return null;
 return {findingId:f.id,risk:"safe",allowedFiles:[f.file!],instruction:f.file===".env.example"?"Document the referenced environment variable names using empty values only.":"Document setup and actual package scripts in README.md."};
},async verify(f,ctx,workspace){const left=await plugin.detect({...ctx,repo:workspace});let passed=!left.some(x=>x.file===f.file);
 if(f.file===".env.example"){const env=await read(workspace,f.file);passed &&=env.split(/\r?\n/).every(l=>!l.trim()||l.trim().startsWith("#")||/^[A-Z][A-Z0-9_]*=$/.test(l));}
 return {passed,checks:[{name:"documentation",passed,detail:"Required documentation and template checks"}]};}};
export default plugin;
