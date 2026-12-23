# Standard-library AST scanner; target Python code is parsed, never imported.
import ast, json, os, sys
from pathlib import Path
root=Path(sys.argv[1]).resolve()
skip={"node_modules","dist","build","coverage","runs","vendor","__pycache__","venv"}
rows=[]; skipped=0
for base, dirs, files in os.walk(root, followlinks=False):
    dirs[:]=sorted(d for d in dirs if not d.startswith(".") and d not in skip and not (Path(base)/d).is_symlink())
    for name in sorted(files):
        p=Path(base)/name
        if not name.endswith(".py") or name.startswith(".") or p.is_symlink(): continue
        rel=p.relative_to(root).as_posix()
        try:
            if p.stat().st_size>1000000: skipped+=1; continue
            tree=ast.parse(p.read_bytes(),filename=rel)
        except SyntaxError as e:
            rows.append(dict(key="syntax",file=rel,line=e.lineno or 1,anchor="syntax")); continue
        except (OSError,ValueError):
            skipped+=1; continue
        counts={}
        def add(key,n,symbol):
            # AST text stays in process output only as a digest, never source.
            import hashlib
            s=key+"|"+symbol+"|"+hashlib.sha256(ast.dump(n,include_attributes=False).encode()).hexdigest()
            i=counts.get(s,0); counts[s]=i+1
            rows.append(dict(key=key,file=rel,line=getattr(n,"lineno",1),anchor=s+"|"+str(i)))
        def walk(n,symbol="module",protected=False):
            if isinstance(n,(ast.FunctionDef,ast.AsyncFunctionDef)):
                symbol=n.name;protected=False
                for default in n.args.defaults+n.args.kw_defaults:
                    if isinstance(default,(ast.List,ast.Dict,ast.Set)):add("mutable",default,symbol)
                for decorator in n.decorator_list:
                    if isinstance(decorator,ast.Call) and decorator.args and isinstance(decorator.args[0],ast.Constant) and isinstance(decorator.args[0].value,str) and decorator.args[0].value.startswith("/admin"):add("auth",decorator,symbol)
            if isinstance(n,ast.ExceptHandler):
                if n.type is None:add("bare",n,symbol)
                if n.body and all(isinstance(x,ast.Pass) for x in n.body):add("catch",n,symbol)
            if isinstance(n,ast.Call):
                name=ast.unparse(n.func)
                if name in ("eval","exec"):add("eval",n,symbol)
                if name in ("os.system","subprocess.getoutput") or (name.startswith("subprocess.") and any(k.arg=="shell" and isinstance(k.value,ast.Constant) and k.value.value is True for k in n.keywords)):add("exec",n,symbol)
                if name.endswith((".execute",".executemany")) and n.args and isinstance(n.args[0],(ast.JoinedStr,ast.BinOp)):add("sql",n,symbol)
                if name=="json.loads" and not protected:add("json",n,symbol)
                if name in ("request.get_json","request.json") and not protected:add("validation",n,symbol)
                if name.endswith("CORSMiddleware") or name.endswith("add_middleware"):
                    if any(k.arg=="allow_origins" and isinstance(k.value,(ast.List,ast.Tuple)) and any(isinstance(x,ast.Constant) and x.value=="*" for x in k.value.elts) for k in n.keywords):add("cors",n,symbol)
            if isinstance(n,ast.Compare) and isinstance(n.left,ast.Name) and len(n.comparators)==1 and isinstance(n.comparators[0],ast.Name) and n.left.id==n.comparators[0].id:add("equality",n,symbol)
            if isinstance(n,ast.Try):
                for child in n.body:walk(child,symbol,True)
                for child in n.handlers+n.orelse+n.finalbody:walk(child,symbol,protected)
                return
            for child in ast.iter_child_nodes(n):walk(child,symbol,protected)
        walk(tree)
print(json.dumps({"findings":rows,"skipped":skipped}))
