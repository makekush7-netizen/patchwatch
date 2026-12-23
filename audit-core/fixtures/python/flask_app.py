from flask import Flask, request
app = Flask(__name__)
@app.post("/submit")
def submit():
    payload = request.get_json()
    return {"result": payload}
