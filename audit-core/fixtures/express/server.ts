// Static fixture only; never execute this application.
declare const app:any,db:any,cors:any;
app.get('/admin',()=>{});
app.use(cors({origin:'*'}));
function parse(input:string){ return JSON.parse(input); }
function query(input:string){db.query("SELECT * FROM records WHERE name="+input);}
function unsafe(input:string){return eval(input);}
function swallowed(){try{throw Error("fixture");}catch{}}
function broken(x:number){debugger;return x===x;}
