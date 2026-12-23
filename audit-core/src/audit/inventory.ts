import {readdir,readFile,lstat,realpath} from "node:fs/promises";
import path from "node:path";
export interface Task {id:string;unit:string;script:string;kind:"build"|"test";manager:"npm"|"pnpm"|"yarn"|"pip";placeholder:boolean}
export interface Unit {dir:string;language:"node"|"python";manager:Task["manager"];lock?:string;tasks:Task[];testFiles:number}
export interface Inventory {units:Unit[];files:string[];languages:Record<string,number>;additionalLocks:string[];limits:string[]}
const ignore=new Set(["node_modules","dist","build","coverage","vendor","runs","venv","__pycache__","site-packages","target"]);
const sourceType=(f:string)=>/\.[cm]?tsx?$/.test(f)?"ts":/\.[cm]?jsx?$/.test(f)?"js":/\.py$/.test(f)?"python":/\.go$/.test(f)?"go":/\.rs$/.test(f)?"rust":/\.java$/.test(f)?"java":/\.cs$/.test(f)?"csharp":/\.(?:cpp|c|h|hpp)$/.test(f)?"c-cpp":/\.php$/.test(f)?"php":undefined;
export async function inventory(repo:string,signal?:AbortSignal):Promise<Inventory>{
 const root=await realpath(repo);const files:string[]=[],limits:string[]=[],languages:Record<string,number>={};let scanned=0;
 async function walk(dir:string,depth:number){if(depth>20){limits.push("Directory depth limit reached.");return;}let entries;try{entries=await readdir(path.join(root,dir),{withFileTypes:true});}catch{limits.push("One or more directories could not be read.");return;}
 for(const e of entries.sort((a,b)=>a.name.localeCompare(b.name))){signal?.throwIfAborted();if(++scanned>40000){limits.push("File count limit reached.");return;}
 if(e.name.startsWith(".")||ignore.has(e.name)||e.isSymbolicLink())continue;const f=path.posix.join(dir,e.name);
 if(e.isDirectory())await walk(f,depth+1);else if(e.isFile()){files.push(f);const l=sourceType(f);if(l)languages[l]=(languages[l]||0)+1;}}}
 await walk("",0);const units:Unit[]=[];const set=new Set(files);
 for(const f of files.filter(f=>path.posix.basename(f)==="package.json")){
 try{const p=path.join(root,f);if((await lstat(p)).size>1024*1024)throw Error("large manifest");const m=JSON.parse(await readFile(p,"utf8"));const dir=path.posix.dirname(f)==="."?"":path.posix.dirname(f);
 const locks=[["npm","package-lock.json"],["npm","npm-shrinkwrap.json"],["pnpm","pnpm-lock.yaml"],["yarn","yarn.lock"]] as const;
 const detected=locks.filter(([,n])=>set.has(path.posix.join(dir,n)));const declared=/^(npm|pnpm|yarn)@/.exec(String(m.packageManager||""))?.[1] as Unit["manager"]|undefined;
 const manager=declared||detected[0]?.[0]||"npm";if(new Set(detected.map(x=>x[0])).size>1&&!declared)limits.push("Ambiguous package manager in "+(dir||"."));
 const lock=detected.find(x=>x[0]===manager)?.[1];const tasks:Task[]=[];
 for(const [name,script] of Object.entries(m.scripts||{})){if(typeof script!=="string"||!script.trim()||!/^[-\w:.]+$/.test(name))continue;const kind=/^(?:test)(?::|$)/.test(name)?"test":/^(?:build)(?::|$)/.test(name)?"build":undefined;if(!kind)continue;
 tasks.push({id:(dir||".")+":"+name,unit:dir,script:name,kind,manager,placeholder:/no test specified|echo\s+["']?no tests|^true$/.test(script)});}
 const testFiles=files.filter(x=>(!dir||x.startsWith(dir+"/"))&&/(?:^|\/)(?:test[-_][^/]+|[^/]+\.(?:test|spec))\.[cm]?[jt]sx?$|(?:^|\/)(?:tests?|__tests__)\/.*\.[cm]?[jt]sx?$/.test(x)).length;
 units.push({dir,language:"node",manager,lock:lock?path.posix.join(dir,lock):undefined,tasks,testFiles});
 }catch{limits.push("Unreadable or invalid Node manifest: "+f);}}
 const pyRoots=new Set(files.filter(f=>/(?:^|\/)(?:requirements\.txt|pyproject\.toml|Pipfile|poetry\.lock|pytest\.ini)$/.test(f)).map(f=>path.posix.dirname(f)==="."?"":path.posix.dirname(f)));
 if(languages.python&&!pyRoots.size&&!units.length)pyRoots.add("");
 for(const dir of pyRoots){const within=files.filter(x=>!dir||x.startsWith(dir+"/"));const count=within.filter(x=>/(?:^|\/)(?:test_[^/]+|[^/]+_test)\.py$/.test(x)).length;const lock=["poetry.lock","Pipfile.lock","requirements.txt","uv.lock"].map(x=>path.posix.join(dir,x)).find(x=>set.has(x));
 units.push({dir,language:"python",manager:"pip",lock,tasks:count?[{id:(dir||".")+":pytest",unit:dir,script:"pytest",kind:"test",manager:"pip",placeholder:false}]:[],testFiles:count});}
 const known=new Set(units.map(u=>u.lock).filter(Boolean));const additionalLocks=files.filter(f=>/(?:^|\/)(?:Cargo\.lock|go\.mod|go\.sum|composer\.lock|Gemfile\.lock|pom\.xml|gradle\.lockfile|pubspec\.lock|conan\.lock|pnpm-lock\.yaml|yarn\.lock|uv\.lock|poetry\.lock|Pipfile\.lock|requirements\.txt)$/.test(f)&&!known.has(f));return {units,files,languages,additionalLocks,limits:[...new Set(limits)]};
}
