import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import {readImageBody,imageUnavailable} from "../hostinger/imageResponse.js";
test("bounded image body accepts small payload",async()=>{
 assert.deepEqual(await readImageBody(new Response(new Uint8Array([1,2,3])),3),Buffer.from([1,2,3]));
});
test("bounded image body aborts oversized undeclared stream",async()=>{
 let cancelled=false;
 const stream=new ReadableStream({start(c){c.enqueue(new Uint8Array(5));},cancel(){cancelled=true;}});
 await assert.rejects(readImageBody(new Response(stream),4),/size limit/);
 assert.equal(cancelled,true);
});
test("image fallback does not redirect upstream",()=>{
 for(const status of [429,503]){
  const r={writeHead(code,headers){this.code=code;this.headers=headers},end(){}};
  imageUnavailable(r,status);
  assert.equal(r.code,status);assert.equal(r.headers.Location,undefined);assert.equal(r.headers["Cache-Control"],"no-store");
 }
});
function analytics(env, storage) {
 const events=[];
 const source=readFileSync(new URL("../src/lib/analytics.ts",import.meta.url),"utf8").replaceAll("import.meta.env",JSON.stringify(env));
 const out=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exports={},window={location:{origin:"https://example.test"},setTimeout(){},addEventListener(){}};
 const document={readyState:"complete",createElement:()=>({}),head:{appendChild(){}}};
 new Function("exports","window","document","localStorage",out)(exports,window,document,storage);
 exports.initAnalytics();
 if(window.gtag)window.gtag=(...args)=>events.push(["ga",...args]);
 if(window.fbq)window.fbq=(...args)=>events.push(["meta",...args]);
 return {exports,events};
}
const item={id:"TEST",name:"Synthetic",price:100,quantity:1};
test("purchase requires paid and noncancelled confirmed status",()=>{
 const {exports:a}=analytics({}, {getItem(){},setItem(){}});
 assert.ok(a.isConfirmedPurchase({status:"confirmed",payment_status:"paid"}));
 for(const order of [{status:"pending",payment_status:"pending",payment_reference:"test"},{status:"cancelled",payment_status:"paid"},{status:"confirmed",payment_status:"refunded"}])assert.equal(a.isConfirmedPurchase(order),false);
});
test("purchase dedup per provider and deterministic event IDs with blocked storage",()=>{
 const {exports:a,events}=analytics({VITE_GA_ID:"synthetic",VITE_META_PIXEL_ID:"synthetic"},{getItem(){throw Error("blocked")},setItem(){throw Error("blocked")}});
 a.trackPurchase("TEST-1",100,[item]);a.trackPurchase("TEST-1",100,[item]);
 assert.equal(events.length,2);
 assert.equal(events[0][3].transaction_id,"TEST-1");
 assert.equal(events[1][4].eventID,"aaraah-purchase-TEST-1");
});
test("disabled providers do not consume purchase dedup marker",()=>{
 let writes=0;const {exports:a}=analytics({}, {getItem(){},setItem(){writes++}});
 a.trackPurchase("TEST-1",100,[item]);assert.equal(writes,0);
});
