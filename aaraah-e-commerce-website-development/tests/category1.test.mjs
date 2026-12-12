import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

function load(path, db) {
  const source = readFileSync(new URL("../src/" + path, import.meta.url), "utf8").replaceAll("import.meta.env", '({VITE_IMG_PROXY:"0"})');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  const imports = {
    ...(path === "services/products.ts" ? { "@/lib/discovery": load("lib/discovery.ts") } : {}),
    "@/lib/supabase": { supabase: db },
    "@/lib/variantEdit": { LOW_STOCK_BELOW: 5 },
    "@/lib/imageResize": {}, "@/lib/thumb": {}, "@/lib/slugs": {}, "@/services/ratings": {},
    "@/lib/mainColor": { mainColorKey: v => (v.color_group || v.color || v.id).toLowerCase(), mainColorLabel: v => v.color_group || v.color || "" },
  };
  new Function("exports", "require", code)(exports, key => {
    if(key.endsWith("/jewellery"))return load("lib/jewellery.ts");
    if (!(key in imports)) throw new Error("Unexpected import: " + key);
    return imports[key];
  });
  return exports;
}
function fakeDB(handler) {
  const calls = [];
  return { calls, from(table) {
    const state = { table, ops: [], filters: {} };
    const q = { then(ok, bad) { calls.push(structuredClone(state)); return Promise.resolve().then(() => handler(state)).then(ok, bad); } };
    for (const method of ["select","eq","neq","gt","gte","lt","in","is","ilike","or","order","limit","range","update","insert","delete","maybeSingle","single","not"]) {
      q[method] = (...args) => {
        state.ops.push([method, ...args]);
        if (method === "select") { state.columns = args[0]; state.options = args[1]; }
        if (["eq","gt","is"].includes(method)) state.filters[method + ":" + args[0]] = args[1];
        if (method === "update") state.patch = args[0];
        return q;
      };
    }
    return q;
  } };
}
const valid = { price: 1000, salePrice: 799, stock: 0, colorGroup: "Blue", discountPercent: null, discountAmount: null };
test("import preserves blank and zero, negative and formatted prices", () => {
  const {importNumber:n} = load("lib/importNumbers.ts");
  assert.equal(n("", "stock"), null); assert.equal(n("0","stock"),0);
  assert.equal(n("₹1,23,456.50"),123456.5); assert.equal(n("-100"),-100); assert.equal(n("20%", "percent"),.2);
  for (const input of ["garbage","12abc","1,2","1.2.3"]) assert.ok(Number.isNaN(n(input)));
});
test("import validates all stock and price values", () => {
  const {importVariantProblem:check}=load("lib/importNumbers.ts");
  assert.equal(check(valid),null); assert.equal(check({...valid,stock:null}),null);
  for (const patch of [{price:0},{price:NaN},{salePrice:1001},{salePrice:0},{stock:-1},{stock:1.5},{stock:1000000},{discountPercent:1.1},{colorGroup:""}]) assert.ok(check({...valid,...patch}));
});
test("mobile editor clears discount on price changes, syncs availability", () => {
  const {checkDraft}=load("lib/variantEdit.ts");
  const row={price:1000,sale_price:800,stock_quantity:4};
  assert.deepEqual(checkDraft(row,{mrp:"1000",selling:"",stock:"0"}).patch,{price:1000,sale_price:null,discount_percent:null,discount_amount:null,stock_quantity:0,is_available:false});
  assert.equal(checkDraft(row,{mrp:"1000",selling:"1001",stock:"4"}).ok,false);
});
test("cart rejects missing stock, malformed quantities and item cap", () => {
  const {assertCartLimit:check}=load("services/cart.ts");
  for(const args of [[0,1,null],[0,-1,20],[0,1.5,20],[20,1,100],[3,2,4]]) assert.throws(()=>check(...args));
  assert.doesNotThrow(()=>check(3,1,4));
});
test("cart stock read errors propagate; hidden categories are not buyable", async () => {
  let db=fakeDB(()=>({error:new Error("offline")}));
  await assert.rejects(load("services/cart.ts",db).fetchVariantStock("v"),/offline/);
  db=fakeDB(()=>({data:{active:true,is_available:true,stock_quantity:8,product:{active:true,category_id:"c",category:{active:false}}}}));
  assert.equal(await load("services/cart.ts",db).fetchVariantStock("v"),0);
});
test("cart lines remain hidden when parent is unavailable", async () => {
  const db=fakeDB(()=>({data:[{id:"hidden",variant:{active:true,product:null}},{id:"visible",variant:{active:true,product:{active:true}}}]}));
  assert.deepEqual((await load("services/cart.ts",db).fetchCart("u")).map(x=>x.id),["visible"]);
});
test("catalogue prefers an available colour variant", () => {
  const {groupByMainColor}=load("services/products.ts");
  const a={id:"a",color_group:"Red",is_available:false,stock_quantity:0,images:[{}],sort_order:0};
  const b={id:"b",color_group:"Red",is_available:true,stock_quantity:2,images:[],sort_order:1};
  assert.equal(groupByMainColor({id:"p"},[a,b])[0].variant.id,"b");
});
test("unrelated variant edit cannot overwrite stock and guards version", async () => {
  const original={id:"v",updated_at:"old",price:1000,sale_price:800,stock_quantity:4,is_available:true,description:"a"};
  const db=fakeDB(()=>({data:[{...original,description:"b"}]}));
  await load("services/products.ts",db).updateVariantFromForm(original,{...original,description:"b"});
  assert.deepEqual(db.calls[0].patch,{description:"b"});
  assert.equal(db.calls[0].filters["eq:updated_at"],"old");
});
test("stale variant save fails and invalid price never writes",async()=>{
  const db=fakeDB(()=>({data:[]}));
  const svc=load("services/products.ts",db);
  await assert.rejects(svc.updateVariantQuick("v",{sale_price:1200},{price:1000}),/exceed/);
  assert.equal(db.calls.length,0);
  await assert.rejects(svc.updateVariantQuick("v",{stock_quantity:0},{stock_quantity:4}),svc.VariantConflictError);
  assert.equal(db.calls[0].patch.is_available,false);
});
test("image reorder reports failed database response",async()=>{
  const db=fakeDB(()=>({error:new Error("failed")}));
  await assert.rejects(load("services/products.ts",db).reorderVariantImages(["a","b"]),/image order/);
});
test("draft publication is scoped and rejects stale drafts",async()=>{
  const db=fakeDB(()=>({data:null}));
  const svc=load("services/products.ts",db);
  await assert.rejects(svc.publishVariantDraft("v","p","sku"),svc.VariantConflictError);
  assert.equal(db.calls[0].filters["eq:active"],false);
  assert.equal(db.calls[0].filters["eq:product_id"],"p");
});
test("dashboard fails on count errors, rather than showing false zeros",async()=>{
  const db=fakeDB(q=>q.table==="site_settings"?{data:{}}:{error:new Error("count failed")});
  await assert.rejects(load("services/admin.ts",db).fetchDashboardStats(),/count failed/);
});
test("dashboard sums all paid order pages even with low row cap",async()=>{
  const db=fakeDB(q=>q.table==="site_settings"?{data:{}}:q.options?.head?{count:4}:q.filters["gt:id"]==="b"?{data:[]}:q.filters["gt:id"]==="a"?{data:[{id:"b",total:200}]}:{data:[{id:"a",total:100}]});
  assert.equal((await load("services/admin.ts",db).fetchDashboardStats()).totalSales,300);
});
test("dashboard attributes sales to payment day",async()=>{
  const now=new Date().toISOString(),old=new Date(Date.now()-86400000*2).toISOString();
  const db=fakeDB(q=>q.filters["gt:id"]?{data:[]}:q.columns?.includes("paid_at")?{data:[{id:"a",total:125,created_at:old,paid_at:now,status:"confirmed",payment_status:"paid"}]}:{data:[]});
  const stats=await load("services/admin.ts",db).fetchDashboardOverview();
  assert.equal(stats.todaySales,125); assert.equal(stats.todayOrders,0);
});
test("order cursor includes timestamp and unique ID",async()=>{
  const db=fakeDB(()=>({data:[]}));
  await load("services/adminOrders.ts",db).fetchOrdersPageAdmin({status:"all",search:"",before:{id:"abc",created_at:"2026-01-01T00:00:00Z"}});
  assert.ok(db.calls[0].ops.some(op=>op[0]==="or"&&op[1].includes("id.lt.abc")));
});
test("stale order update rejects zero matching rows",async()=>{
  const db=fakeDB(()=>({data:[]}));
  const svc=load("services/orders.ts",db);
  await assert.rejects(svc.updateOrderStatus("o","confirmed",{status:"pending",payment_status:"paid",updated_at:"old"}),svc.OrderConflictError);
  assert.equal(db.calls[0].filters["eq:updated_at"],"old");
});
test("settings update only changed values and rejects concurrent edit",async()=>{
  const db=fakeDB(()=>({data:null}));
  await assert.rejects(load("services/siteSettings.ts",db).updateSiteSettings({tagline:"new"},{tagline:null}),/changed elsewhere/);
  assert.deepEqual(db.calls[0].patch,{tagline:"new"});
  assert.equal(db.calls[0].filters["is:tagline"],null);
});

test("similar products rank full catalogue deterministically and exclude current Main Color", () => {
  const { rankSimilarVariants } = load("services/products.ts");
  const v = (id, patch = {}) => ({id,active:true,is_available:true,stock_quantity:3,color_group:id,color:id,price:1000,sale_price:null,created_at:"2026-01-01",images:[],sort_order:0,fabric_type:"Silk",best_for:"Wedding",...patch});
  const p = (id, variants, patch = {}) => ({id,active:true,category_id:"saree",collection_id:"festive",variants,...patch});
  const current = v("current",{color_group:"Red"});
  const all = [
    p("current-product",[current,v("same-red",{color_group:"Red"}),v("sibling",{color_group:"Blue"})]),
    p("near-fabric",[v("near",{price:1050})]),
    p("far-price",[v("far",{price:4000})]),
    p("other-fabric",[v("cotton",{fabric_type:"Cotton",best_for:"Daily Wear"})]),
    p("wrong-category",[v("kurta")],{category_id:"kurta"}),
    p("unavailable",[v("out",{is_available:false,stock_quantity:0})]),
    p("inactive-product",[v("hidden")],{active:false}),
    p("inactive-variant",[v("hidden-variant",{active:false})]),
    ...Array.from({length:30},(_,i)=>p("distractor-"+i,[v("distractor-"+i,{fabric_type:"Linen",best_for:"Daily Wear",created_at:"2026-12-01"})],{category_id:"other"}))
  ];
  const result = rankSimilarVariants(all, "current", 4).map(x=>x.variant.id);
  assert.deepEqual(result,["sibling","near","far","cotton"]);
  assert.deepEqual(rankSimilarVariants(all.slice().reverse(),"current",4).map(x=>x.variant.id),result);
  const ids=rankSimilarVariants(all,"current",100).map(x=>x.variant.id);
  for(const hidden of ["current","same-red","hidden","hidden-variant"]) assert.ok(!ids.includes(hidden));
  assert.equal(ids.at(-1),"out");
  assert.deepEqual(rankSimilarVariants(all,"missing"),[]);
  assert.deepEqual(rankSimilarVariants(all,"current",0),[]);
});
test("similar products group variations and prefer available representative",()=>{
  const {rankSimilarVariants}=load("services/products.ts");
  const v=(id,patch={})=>({id,active:true,color_group:"Red",is_available:true,stock_quantity:1,price:1000,sale_price:null,created_at:"2026-01-01",images:[],...patch});
  const p=(id,variants)=>({id,active:true,category_id:"saree",variants});
  const all=[p("a",[v("current")]),p("b",[v("unavailable",{stock_quantity:0,is_available:false,sort_order:0}),v("available",{sort_order:1})])];
  assert.deepEqual(rankSimilarVariants(all,"current").map(x=>x.variant.id),["available"]);
});

test("public reviews request no account IDs; ownership uses authenticated helper", async () => {
  const calls = [];
  const rows = [{id:"r1",rating:5},{id:"r2",rating:4}];
  const db = fakeDB(() => ({data:rows}));
  db.rpc = async (name, args) => { calls.push({name,args}); return {data:[{review_id:"r2"}]}; };
  const svc=load("services/reviews.ts",db);
  const guest=await svc.fetchReviews("p");
  assert.equal(calls.length,0);
  assert.deepEqual(guest,rows);
  const member=await svc.fetchReviews("p",true);
  assert.equal(calls[0].name,"my_published_review_ids");
  assert.deepEqual(member.map(r=>r.is_mine),[false,true]);
  assert.ok(db.calls.every(c=>!c.columns.includes("user_id")));
});
test("reviews continue to display before helper deployment; admin projection is explicit", async () => {
  const db=fakeDB(()=>({data:[{id:"r"}]}));
  db.rpc=async()=>({error:{code:"PGRST202"}});
  const svc=load("services/reviews.ts",db);
  assert.deepEqual(await svc.fetchReviews("p",true),[{id:"r"}]);
  await svc.fetchAllReviewsAdmin();
  assert.ok(db.calls.every(c=>!c.columns.includes("user_id")&&!c.columns.includes("*")));
});

function discoveryCatalogue() {
  const first = {id:"a",sku:"107S104",color:"Maroon",color_group:"Red",active:true,
    is_available:true,stock_quantity:3,price:1500,sale_price:999,attributes:{size:"S,M"},
    fabric_type:"Silk",best_for:"Wedding, Party",images:[],created_at:"2026-01-01"};
  const product = {id:"p",name:"Floral Saree",active:true,category_id:"cat",collection_id:"festive",variants:[
    first, {...first,id:"b",sku:"107S105",color:"Wine",best_for:"Daily",fabric_type:"Cotton",collection_id:"other"},
    {...first,id:"c",sku:"107S106",color:"Blue",color_group:"Blue",stock_quantity:0},
    {...first,id:"hidden",sku:"private",active:false,fabric_type:"Linen"}]};
  const db = fakeDB(({table,columns,filters,ops}) => {
    if (filters["gt:id"]) return {data:[]};
    if (columns === "id") {
      const term = ops.find(op => op[0] === "ilike")?.[2];
      if (table==="product_variants" && term==="%keyword%") return {data:[{id:"b"}]};
      if (table==="products" && term==="%description%") return {data:[{id:"p"}]};
      return {data:[]};
    }
    if (filters["eq:slug"]) return {data:product};
    return {data:[product]};
  });
  return {db,...load("services/products.ts",db)};
}

test("mixed terms and spelling variants return the intended shade",async()=>{
  const {fetchProducts}=discoveryCatalogue();
  for(const search of ["maroon silk sari","maroon साड़ी","silk maroon sarees","107s104"]) {
    const result=await fetchProducts({search});
    assert.deepEqual(result.cards.map(c=>c.variant.id),["a"],search);
  }
  assert.equal((await fetchProducts({search:"private"})).total,0);
  assert.equal((await fetchProducts({search:"%_*"})).total,0);
});
test("fabric, occasion, stock and sale price apply before Main Color grouping",async()=>{
  const {fetchProducts}=discoveryCatalogue();
  const result=await fetchProducts({fabric:"silk",occasion:"party",inStockOnly:true,maxPrice:999});
  assert.deepEqual(result.fabrics,["Cotton","Silk"]);
  assert.deepEqual(result.occasions,["Daily","Party","Wedding"]);
  assert.equal(result.total,1);
  assert.equal((await fetchProducts({fabric:"Silk",occasion:"Daily"})).total,0);
  assert.equal((await fetchProducts({fabric:"Cotton"})).cards[0].variant.id,"b");
  assert.equal((await fetchProducts({minPrice:1000})).total,0);
});
test("collection overrides keep filters within the requested range",async()=>{
  const {fetchProducts}=discoveryCatalogue();
  const result=await fetchProducts({}, {collectionId:"other"});
  assert.deepEqual(result.fabrics,["Cotton"]);
  assert.equal(result.cards[0].variant.sku,"107S105");
});
test("description and variant keyword lookups return IDs and are reused on filter changes",async()=>{
  const {db,fetchProducts}=discoveryCatalogue();
  assert.equal((await fetchProducts({search:"description"})).total,2);
  assert.equal((await fetchProducts({search:"keyword"})).cards[0].variant.id,"b");
  const count=db.calls.length;
  assert.equal((await fetchProducts({search:"keyword",fabric:"Silk"})).total,0);
  assert.equal(db.calls.length,count);
});
test("shareable filters preserve search and category, clear filters, reject bad page/sort",()=>{
  const {readFilters,filterParams,pageLinks}=load("lib/discovery.ts");
  const params=filterParams(new URLSearchParams("q=sari&category=women"),{fabric:"Silk & Cotton",occasion:"Party",page:3,sort:"rating",inStockOnly:true,minPrice:0});
  const parsed=readFilters(new URLSearchParams(params.toString()));
  assert.equal(parsed.fabric,"Silk & Cotton");
  assert.equal(parsed.page,3);
  assert.equal(parsed.inStockOnly,true);
  assert.equal(parsed.minPrice,0);
  assert.equal(filterParams(params,{}).toString(),"q=sari&category=women");
  assert.equal(readFilters(new URLSearchParams("sort=oops")).sort,"newest");
  assert.equal(readFilters(new URLSearchParams("page=-12")).page,1);
  assert.deepEqual(pageLinks(250,60),[1,58,59,60,61,62,250]);
});
test("product prefetch is used only once and never for another slug",async()=>{
  const {db,prepareProduct,fetchProductBySlug}=discoveryCatalogue();
  prepareProduct("design");
  await fetchProductBySlug("design");
  assert.equal(db.calls.length,1);
  await fetchProductBySlug("design");
  assert.equal(db.calls.length,2);
  prepareProduct("design");
  await fetchProductBySlug("another");
  assert.equal(db.calls.length,4);
});

test("jewellery filters apply to one variant, survive share links and work with search",async()=>{
 const attrs={jewellery_type:"Earrings",base_metal:"Brass",stone:"Pearl",plating:"Gold",jewellery_style:"Jhumka"};
 const item={active:true,id:"p",category_id:"cat",name:"Lotus",variants:[attrs,{...attrs,stone:"Ruby",base_metal:"Silver"}].map((attributes,i)=>({id:String(i),color:"Gold",color_group:"Gold",sku:"J"+i,attributes,price:799,stock_quantity:3,active:true,is_available:true,images:[]}))};
 const db=fakeDB(({columns,filters})=>({data:columns==="id"||filters["gt:id"]?[]:[item]}));
 const {fetchProducts}=load("services/products.ts",db);
 const {filterParams,readFilters}=load("lib/discovery.ts");
 const params=filterParams(new URLSearchParams("category=custom"),attrs);
 assert.equal(params.get("category"),"custom");
 const res=await fetchProducts({...readFilters(params),search:"brass jhumka earring"});
 assert.equal(res.cards[0].variant.id,"0");
 assert.equal((await fetchProducts({base_metal:"Brass",stone:"Ruby"})).total,0);
 assert.equal((await fetchProducts({stone:"Ruby"})).cards[0].variant.id,"1");
});
