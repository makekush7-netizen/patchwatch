import {count} from './lookup.js';
const a=Array.from({length:3000},(_,i)=>i%200);
count(a,a);
const start=performance.now();
for(let i=0;i<2;i++) count(a,a);
console.log(performance.now()-start);
