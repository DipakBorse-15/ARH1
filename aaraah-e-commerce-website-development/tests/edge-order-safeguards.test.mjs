import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

function boot(name, handler, gateway = async()=>{throw new Error("External requests disabled in tests")}) {
  const calls=[];
  const db = {auth:{getUser:async()=>({data:{user:{id:"test-user"}}})}, from(table){
    const q={table, ops:[], then(resolve,reject){calls.push({table,ops:q.ops.slice()});return Promise.resolve().then(()=>handler(q)).then(resolve,reject)}};
    for(const op of ["select","eq","neq","gte","is","order","limit","maybeSingle","single","update","delete","insert","in"]){
      q[op]=(...args)=>{q.ops.push([op,...args]);return q};
    }
    return q;
  },rpc:async(name,args)=>{calls.push({table:"rpc",ops:[[name,args]]});return handler({table:"rpc",ops:[[name,args]]})}};
  let serve;
  const source=readFileSync(new URL("../supabase/functions/"+name+"/index.ts",import.meta.url),"utf8");
  const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  new Function("exports","require","Deno","fetch",code)({},name=>{assert.equal(name,"npm:@supabase/supabase-js@2");return {createClient:()=>db}}, {serve:fn=>serve=fn,env:{get:()=>"synthetic"}},gateway);
  return {calls, invoke:async(body,method="POST")=>{const res=await serve(new Request("https://example.test",{method,headers:{Authorization:"Bearer synthetic","Content-Type":"application/json"},...(method==="GET"?{}:{body:JSON.stringify(body)})}));return {status:res.status,body:await res.json()}}};
}
const payload={items:[{variant_id:"v1",quantity:1}],full_name:"Test Customer",mobile:"9999999999",email:"test@example.test",address_line1:"Test address",city:"Surat",state:"Gujarat",pincode:"395001",payment_method:"razorpay"};
const has=(q,op,col)=>q.ops.some(a=>a[0]===op&&(col===undefined||a[1]===col));
test("checkout rejects failed atomic reservation without writes or gateway calls",async()=>{
 const app=boot("create-order",q=>({error:{code:"TEST"},data:null}));
 const r=await app.invoke(payload);assert.equal(r.status,503);
 assert.equal(app.calls.length,1);
 assert.equal(app.calls[0].ops[0][0],"reserve_checkout_order");
});
test("pending checkout without gateway ID does not reserve again",async()=>{
 const app=boot("create-order",q=>({data:{state:"preparing"}}));
 assert.equal((await app.invoke({...payload,buy_now:true})).status,409);
 assert.equal(app.calls[0].ops[0][1].p_payload.buy_now,true);
 assert.equal(app.calls.length,1);
});
test("existing linked checkout returns without creating a new payment",async()=>{
 const app=boot("create-order",q=>({data:{state:"existing",id:"o1",order_number:"A1",total:123,razorpay_order_id:"test"}}));
 const r=await app.invoke(payload);assert.equal(r.status,200);assert.equal(r.body.order_id,"o1");
 assert.equal(app.calls.length,1);
});
test("atomic reservation rate limit and coupon failures stop the request",async()=>{
 const limited=boot("create-order",q=>({data:{state:"rate_limited"}}));
 assert.equal((await limited.invoke(payload)).status,429);
 const refused=boot("create-order",q=>({error:{code:"P0001",message:"This coupon cannot be used"}}));
 const r=await refused.invoke({...payload,coupon_code:"SAVE"});assert.equal(r.status,409);
 assert.equal(r.body.error,"This coupon cannot be used");assert.equal(refused.calls.length,1);
});
test("both order handlers reject unsupported methods",async()=>{
 for(const name of ["create-order","cancel-order"]){const app=boot(name,()=>{throw Error("No DB calls expected")});assert.equal((await app.invoke({},"GET")).status,405);assert.equal(app.calls.length,0)}
});
test("cancellation stops when account authorization read fails",async()=>{
 const app=boot("cancel-order",q=>{assert.equal(q.table,"profiles");return {error:{code:"TEST"}}});
 const r=await app.invoke({order_id:"o1"});assert.equal(r.status,503);assert.equal(app.calls.length,1);
});
test("cancellation uses status and payment status compare-and-set",async()=>{
 const app=boot("cancel-order",q=>{
  if(q.table==="profiles")return {data:{role:"customer"}};
  if(has(q,"update"))return {data:[]};
  return {data:{id:"o1",user_id:"test-user",status:"pending",payment_status:"pending"}};
 });
 const r=await app.invoke({order_id:"o1"});assert.equal(r.status,409);
 const update=app.calls.find(q=>has(q,"update"));
 assert.ok(update.ops.some(a=>a[0]==="eq"&&a[1]==="payment_status"&&a[2]==="pending"));
});

const newOrder={state:"created",id:"o1",order_number:"A1",total:123,created_at:"2026-12-05T05:00:00Z"};
test("gateway success returns payment info only after guarded link",async()=>{
 const app=boot("create-order",q=>q.table==="rpc"?{data:newOrder}:{data:[{id:"o1"}]},async()=>new Response(JSON.stringify({id:"gateway_order_test"}),{status:200}));
 const r=await app.invoke(payload);
 assert.equal(r.status,200);
 assert.equal(r.body.pay.razorpay_order_id,"gateway_order_test");
 const q=app.calls.find(q=>has(q,"update"));
 assert.ok(q.ops.some(a=>a[0]==="eq"&&a[1]==="status"&&a[2]==="pending"));
 assert.ok(q.ops.some(a=>a[0]==="is"&&a[1]==="razorpay_order_id"&&a[2]===null));
});
test("gateway link lost race never returns payment info",async()=>{
 const app=boot("create-order",q=>q.table==="rpc"?{data:newOrder}:{data:[]},async()=>new Response(JSON.stringify({id:"gateway_order_test"}),{status:200}));
 const r=await app.invoke(payload);assert.equal(r.status,500);assert.equal(r.body.pay,undefined);
 const cleanup=app.calls.at(-1);
 assert.ok(cleanup.ops.some(a=>a[0]==="is"&&a[1]==="razorpay_order_id"&&a[2]===null));
});
test("gateway failure cancels only still-pending unlinked reservation",async()=>{
 const app=boot("create-order",q=>q.table==="rpc"?{data:newOrder}:{data:[]},async()=>{throw new Error("synthetic gateway outage")});
 const r=await app.invoke(payload);assert.equal(r.status,400);
 const q=app.calls.find(q=>has(q,"update"));
 assert.ok(q.ops.some(a=>a[0]==="eq"&&a[1]==="payment_status"&&a[2]==="pending"));
 assert.ok(q.ops.some(a=>a[0]==="is"&&a[1]==="razorpay_order_id"&&a[2]===null));
});
