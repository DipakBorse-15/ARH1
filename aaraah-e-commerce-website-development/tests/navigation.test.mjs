import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

function load(name) {
  const source = readFileSync(new URL("../src/lib/" + name + ".ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  new Function("exports", "require", outputText)(exports, (path) => load(path.slice(2)));
  return exports;
}
const { buildNavigation, menuGroups } = load("storeNavigation");
const make = (slug) => ({ name: slug, slug, id: slug, active: true });
const cols = ["festive", "earrings", "unused"].map(make);
const cats = ["jewellery", "lehengas", "sarees", "empty"].map(make);
const product = (category_id, patch = {}) => ({
  category_id,
  active: true,
  collection_id: "festive",
  variants: [{ active: true, is_available: true, stock_quantity: 2, images: [], ...patch }],
});

test("new stock does not move menu links; no stock, no jewellery link", () => {
  const products = [product("lehengas"), product("sarees"), product("jewellery", { stock_quantity: 0 })];
  const nav = buildNavigation(cats, cols, products);
  assert.deepEqual(
    nav.categories.map((c) => c.slug),
    ["sarees", "lehengas"],
  );
  assert.deepEqual(
    nav.collections.map((c) => c.slug),
    ["festive"],
  );
  assert.deepEqual(
    menuGroups(nav).map((g) => g.id),
    ["categories", "collections"],
  );
  assert.deepEqual(nav, buildNavigation([...cats].reverse(), cols, products.reverse()));
});
test("jewellery respects variant collection override and scopes shared collections", () => {
  const nav = buildNavigation(cats, cols, [
    product("sarees"),
    product("jewellery", { collection_id: "earrings" }),
    product("jewellery"),
  ]);
  assert.deepEqual(
    nav.jewellery.map((l) => l.to),
    ["/category/jewellery/all", "/collection/festive?category=jewellery", "/collection/earrings?category=jewellery"],
  );
  assert.equal(buildNavigation(cats, cols, [product("jewellery", { collection_id: "earrings" })]).jewellery.length, 2);
});
test("a standalone jewellery type can launch without an umbrella category", () => {
  const nav = buildNavigation([make("earrings")], [], [product("earrings")]);
  assert.equal(nav.jewellery[0].to, "/category/earrings");
});
test("unavailable and inactive inventory cannot generate store links", () => {
  const nav = buildNavigation([...cats, { ...make("other"), active: false }], cols, [
    product("other"),
    product("empty", { is_available: false }),
    product("lehengas", { active: false }),
    { ...product("jewellery"), active: false },
    product("sarees", { stock_quantity: -1 }),
  ]);
  assert.deepEqual(menuGroups(nav), []);
});
test("links encode punctuation, split occasions and exclude jewellery from fabrics", () => {
  const nav = buildNavigation(cats, cols, [
    product("sarees", { fabric_type: "Silk & Cotton", best_for: "Wedding, Party" }),
    product("jewellery", { fabric_type: "Alloy", best_for: "party" }),
  ]);
  assert.deepEqual(
    nav.fabrics.map((f) => f.to),
    ["/search?fabric=Silk+%26+Cotton&stock=1"],
  );
  assert.equal(nav.occasions.length, 2);
});
test("admin photos take priority; missing photos use available variant thumbnails", () => {
  const nav = buildNavigation(
    [{ ...make("sarees"), image: "admin.jpg" }, make("blouses")],
    cols,
    ["sarees", "blouses"].map((key) => product(key, { images: [{ url: "large.jpg", thumb_url: "small.jpg" }] })),
  );
  assert.deepEqual(
    nav.categories.map((c) => c.image),
    ["admin.jpg", "small.jpg"],
  );
});
test("a growing catalogue keeps the number of top-level menu groups bounded", () => {
  const categories = Array.from({ length: 60 }, (_, i) => make("style-" + i));
  const nav = buildNavigation(
    categories,
    cols,
    categories.map((c) => product(c.id)),
  );
  assert.equal(nav.categories.length, 60);
  assert.equal(menuGroups(nav).length, 2);
});

test("display upcoming active departments without creating empty catalogue links",()=>{
 const nav=buildNavigation([...cats,{...make("disabled"),active:false}],cols,[product("sarees")]);
 assert.equal(nav.menuCategories.filter(c=>!c.soon).length,1);
 assert.equal(nav.menuCategories.find(c=>c.slug==="jewellery").soon,true);
 assert.ok(!nav.menuCategories.some(c=>c.slug==="disabled"));
 assert.deepEqual(nav.categories.map(c=>c.slug),["sarees"]);
});
test("manual Jewellery category with custom slug uses scoped, stocked types once",()=>{
 const root={...make("custom-jewels"),name:"Jewellery"};
 const nav=buildNavigation([root],cols,[product(root.id,{attributes:{jewellery_type:"Earrings"},collection_id:"earrings"}),product(root.id,{attributes:{jewellery_type:"Rings"},stock_quantity:0})]);
 assert.deepEqual(nav.jewellery.map(l=>l.to),["/category/custom-jewels/all","/category/custom-jewels/all?jewellery_type=Earrings&stock=1"]);
});
