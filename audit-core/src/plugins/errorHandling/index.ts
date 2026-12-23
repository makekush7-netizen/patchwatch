import type { Plugin } from "../contract.ts";
import { detectScope, jsFindings } from "../kush-shared.ts";
import { policy } from "./policy.ts";

const plugin:Plugin={manifest:{id:"errorHandling",owner:"kush",name:"Error handling",description:"Local syntax analysis plus optional external scanner findings; conservative verification",version:"1.0.0",requires:["tests"],reportOnly:false},policy,
 async detect(ctx){return detectScope("errorHandling",ctx);},
 async plan(){return null;},async verify(){return {passed:false,checks:[{name:"manual review",passed:false,detail:"No automatic repair policy for these findings."}]};}
};
export default plugin;
