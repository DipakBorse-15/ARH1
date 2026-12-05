import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import ts from "typescript";
function boot(name, options={}) {
  let serve;const calls=[];const emails=[];
  const db={rpc:async(name)=>{calls.push(name);return options.snapshot ? {data:options.snapshot} : {error:{code:"TEST"}}},auth:{getUser:async()=>({data:{user:{id:"test-admin",factors:[]}}}),admin:{listUsers:async()=>({data:{users:[]}})}},from(table){
    const q={ops:[],then(resolve,reject){calls.push(table);let data=table==="profiles"?{role:"admin"}:table==="orders"?options.order:[];if(name==="weekly-backup"){data=table==="products"&&!q.ops.some(x=>x[0]==="gt")?[{id:"1",name:"Sample"}]:[];}return Promise.resolve(options.fail===table?{error:{code:"TEST"}}:{data}).then(resolve,reject)}};
    for(const op of ["select","eq","maybeSingle","single","order","limit","gt"])q[op]=(...args)=>{q.ops.push([op,...args]);return q};return q;
  }};
  const source=readFileSync(new URL("../supabase/functions/"+name+"/index.ts",import.meta.url),"utf8");
  const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  new Function("exports","require","Deno","fetch",code)({},()=>({createClient:()=>db}),{serve:fn=>serve=fn,env:{get:k=>k==="BACKUP_CRON_KEY"?"test-cron":"synthetic"}},async(url,init)=>{assert.equal(url,"https://api.resend.com/emails");emails.push(JSON.parse(init.body));return new Response("{}",{status:200})});
  return {calls,emails,invoke:async(body={},aal="aal2",method="POST")=>{const token="header."+Buffer.from(JSON.stringify({aal})).toString("base64url")+".signature";const r=await serve(new Request("https://example.test",{method,headers:{authorization:"Bearer "+token,"x-cron-key":"test-cron","content-type":"application/json"},...(method==="POST"?{body:JSON.stringify(body)}:{})}));return r.status}};
}
const order={id:"o1",order_number:"TEST",status:"shipped",payment_method:"razorpay",payment_status:"paid",items:[],email:"test@example.test"};
for(const name of ["send-shipped-email","send-payment-confirmed-email"]){
 test(name+" requires MFA even when no factors are returned",async()=>{const app=boot(name,{order});assert.equal(await app.invoke({order_id:"o1"},"aal1"),403);assert.equal(app.emails.length,0);assert.ok(!app.calls.includes("orders"));});
 test(name+" blocks unpaid order",async()=>{const app=boot(name,{order:{...order,payment_status:"pending"}});assert.equal(await app.invoke({order_id:"o1"}),409);assert.equal(app.emails.length,0);});
 test(name+" allows appropriate paid notification",async()=>{const app=boot(name,{order});assert.equal(await app.invoke({order_id:"o1"}),200);assert.equal(app.emails.length,1);});
 test(name+" blocks failed profile check",async()=>{const app=boot(name,{order,fail:"profiles"});assert.equal(await app.invoke({order_id:"o1"}),503);assert.equal(app.emails.length,0);});
}
test("delivered message requires delivered status",async()=>{const app=boot("send-shipped-email",{order});assert.equal(await app.invoke({order_id:"o1",kind:"delivered"}),409);assert.equal(app.emails.length,0)});
test("shipment message requires shipped status",async()=>{const app=boot("send-shipped-email",{order:{...order,status:"confirmed"}});assert.equal(await app.invoke({order_id:"o1"}),409);assert.equal(app.emails.length,0)});
test("fallback backup includes refund and cart tables and checks a second page",async()=>{const app=boot("weekly-backup");assert.equal(await app.invoke(),503);assert.ok(app.calls.includes("payment_refund_intents"));assert.ok(app.calls.includes("cart_items"));assert.equal(app.calls.filter(x=>x==="products").length,2);const a=app.emails[0].attachments[0];const d=JSON.parse(gunzipSync(Buffer.from(a.content,"base64")));assert.equal(d.complete,false);assert.equal(d.consistency,"multi-query-logical-export");assert.equal(d.tables.products.length,1);});
test("partial backup is explicitly marked incomplete",async()=>{const app=boot("weekly-backup",{fail:"orders"});assert.equal(await app.invoke(),503);assert.match(app.emails[0].subject,/INCOMPLETE/);const d=JSON.parse(gunzipSync(Buffer.from(app.emails[0].attachments[0].content,"base64")));assert.equal(d.complete,false);assert.ok(d.problems.includes("orders: read incomplete"));});

test("weekly backup prefers a consistent snapshot with no fallback queries",async()=>{
 const tables=Object.fromEntries(["products","product_variants","product_images","categories","collections","category_collections","hero_slides","site_settings","profiles","addresses","orders","order_items","coupons","coupon_redemptions","reviews","wishlist_items","cart_items","payment_refund_intents","auth_users"].map(t=>[t,[]]));
 tables.products=[{id:"1",name:"Synthetic"}];
 const app=boot("weekly-backup",{snapshot:{state:"complete",snapshot_at:"2026-12-05T00:00:00Z",tables}});
 assert.equal(await app.invoke(),200);assert.deepEqual(app.calls,["shop_backup_snapshot"]);
 const d=JSON.parse(gunzipSync(Buffer.from(app.emails[0].attachments[0].content,"base64")));
 assert.equal(d.complete,true);assert.equal(d.consistency,"single-statement-logical-snapshot");assert.equal(d.snapshot_at,"2026-12-05T00:00:00Z");assert.equal(d.tables.products.length,1);
});
