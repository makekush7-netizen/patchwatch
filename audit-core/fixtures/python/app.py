# FastAPI/Flask-style static fixture; do not run.
import json
def parse(raw): return json.loads(raw)
def unsafe(raw): return eval(raw)
def mutable(values=[]): return values
def swallowed():
    try: raise ValueError("fixture")
    except: pass
def query(cursor, name): cursor.execute(f"SELECT * FROM records WHERE name={name}")
