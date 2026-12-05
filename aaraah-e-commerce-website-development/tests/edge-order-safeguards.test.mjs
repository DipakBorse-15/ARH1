import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

function boot(name, handler) {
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
  new Function("exports","require","Deno","fetch",code)({},name=>{assert.equal(name,"npm:@supabase/supabase-js@2");return {createClient:()=>db}}, {serve:fn=>serve=fn,env:{get:()=>"synthetic"}},async()=>{throw new Error("External requests disabled in tests")});
  return {calls, invoke:async(body,method="POST")=>{const res=await serve(new Request("https://example.test",{method,headers:{Authorization:"Bearer synthetic","Content-Type":"application/json"},...(method==="GET"?{}:{body:JSON.stringify(body)})}));return {status:res.status,body:await res.json()}}};
}
const payload={items:[{variant_id:"v1",quantity:1}],full_name:"Test Customer",mobile:"9999999999",email:"test@example.test",address_line1:"Test address",city:"Surat",state:"Gujarat",pincode:"395001",payment_method:"razorpay"};
const has=(q,op,col)=>q.ops.some(a=>a[0]===op&&(col===undefined||a[1]===col));
const recent=(q)=>q.ops.some(a=>a[0]==="select"&&String(a[1]).includes("order_number"));
test("checkout rejects failed recent order verification before any writes",async()=>{
 const app=boot("create-order",q=>recent(q)?{error:{code:"TEST"},data:null}:{data:[]});
 const r=await app.invoke(payload);assert.equal(r.status,503);
 assert.ok(app.calls.every(q=>!has(q,"insert")&&!has(q,"update")&&!has(q,"delete")));
});
test("checkout rejects failed rate verification before any writes",async()=>{
 const app=boot("create-order",q=>recent(q)?{data:[]}:{error:{code:"TEST"},data:null});
 const r=await app.invoke(payload);assert.equal(r.status,503);
 assert.ok(app.calls.every(q=>!has(q,"insert")&&!has(q,"update")&&!has(q,"delete")));
 const q=app.calls.find(recent);
 assert.ok(q.ops.some(a=>a[0]==="eq"&&a[1]==="buy_now"&&a[2]===false));
 assert.ok(q.ops.some(a=>a[0]==="eq"&&a[1]==="payment_method"&&a[2]==="razorpay"));
});
test("pending checkout without a gateway ID never starts a second reservation",async()=>{
 const app=boot("create-order",q=>recent(q)?{data:[{id:"o1",items:payload.items,coupon_code:null,razorpay_order_id:null}]}:{data:[]});
 const r=await app.invoke({...payload,buy_now:true});assert.equal(r.status,409);
 assert.ok(app.calls.every(q=>!has(q,"insert")&&!has(q,"update")&&!has(q,"delete")));
 assert.ok(app.calls.find(recent).ops.some(a=>a[0]==="eq"&&a[1]==="buy_now"&&a[2]===true));
});
test("checkout stops when previous order cancellation cannot be confirmed",async()=>{
 const app=boot("create-order",q=>has(q,"update")?{error:{code:"TEST"}}:{data:[]});
 const r=await app.invoke(payload);assert.equal(r.status,503);
 assert.ok(app.calls.every(q=>q.table==="orders"));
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
function couponMock(q, mode) {
 if(q.table==="orders"){
   if(recent(q))return {data:[]};
   if(has(q,"insert"))return {data:{id:"order1"}};
   return {data:[]};
 }
 if(q.table==="product_variants")return {data:[{id:"v1",sku:"S1",price:100,active:true,is_available:true,stock_quantity:3,products:{name:"Sample",active:true,category_id:null}}]};
 if(q.table==="rpc"){
   if(q.ops[0][0]==="compute_coupon")return {data:[{coupon_id:"c1",code:"SAVE",discount:10}]};
   if(q.ops[0][0]==="generate_order_number")return {data:"ORDER1"};
   throw Error("Stock must not be reserved for unverifiable coupon");
 }
 if(q.table==="order_items")return {data:[]};
 if(q.table==="coupon_redemptions"){
   if(has(q,"insert"))return {data:[]};
   return {count:null,error:{code:"TEST"}};
 }
 if(q.table==="coupons")return mode==="limits"?{error:{code:"TEST"}}:{data:{active:true,usage_limit:5,per_user_limit:1}};
 throw Error("Unexpected table "+q.table);
}
for(const mode of ["limits","count"]){
 test("unverifiable coupon "+mode+" fails closed before stock reservation",async()=>{
   const app=boot("create-order",q=>couponMock(q,mode));
   const r=await app.invoke({...payload,coupon_code:"SAVE"});
   assert.equal(r.status,503);
   assert.ok(app.calls.some(q=>q.table==="orders"&&has(q,"delete")));
   assert.ok(!app.calls.some(q=>q.table==="rpc"&&q.ops[0][0]==="decrement_variant_stock"));
 });
}
