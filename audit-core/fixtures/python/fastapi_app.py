from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
app = FastAPI()
app.add_middleware(CORSMiddleware, allow_origins=["*"])
@app.get("/admin/status")
async def admin_status():
    return {"status": "fixture"}
@app.post("/submit")
async def submit(request: Request):
    return await request.json()
