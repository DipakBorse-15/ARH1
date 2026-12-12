import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { selectProductMeta } from "../api/_lib/productMeta.js";
import { offerPolicy } from "../api/_lib/offerPolicy.js";

const read = (file) => readFileSync(new URL("../" + file, import.meta.url), "utf8");

test("dispatch skips Sunday, transit uses calendar days and the store uses IST", () => {
  const js = ts.transpile(read("src/lib/delivery.ts"), { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 });
  const exports = {};
  vm.runInNewContext(js, { exports });
  const estimate = iso => exports.deliveryWindowText(new Date(iso));
  assert.equal(estimate("2026-12-11T18:29:00Z"), "16 Dec – 21 Dec");
  assert.equal(estimate("2026-12-11T18:30:00Z"), "18 Dec – 22 Dec");
  assert.equal(estimate("2026-12-29T12:00:00Z"), "3 Jan – 7 Jan");
});

test("shipping is free, customers arrange their own return with no fixed fee", () => {
  const { shippingDetails: shipping, hasMerchantReturnPolicy: returns } = offerPolicy;
  assert.equal(shipping.shippingRate.value, 0);
  const { transitTime, handlingTime } = shipping.deliveryTime;
  assert.deepEqual([handlingTime.minValue, handlingTime.maxValue, transitTime.minValue, transitTime.maxValue], [1, 3, 4, 6]);
  assert.equal(returns.merchantReturnDays, 2);
  assert.equal(returns.returnFees, "https://schema.org/ReturnFeesCustomerResponsibility");
  assert.ok(!("returnShippingFeesAmount" in returns));
});

test("variant metadata uses the exact SKU, falls back to colour, and shares one canonical", () => {
  const product = { name: "Saree", slug: "temple", category: { name: "Sarees" } };
  const variants = ["Purple", "Dusty Pink", "Dusty Pink"].map((color, i) => ({
    color, sku: "111S10" + (i + 1), images: [{ url: "image-" + i }], price: 1000 + i,
  }));
  const meta = key => selectProductMeta({ product, variants }, key);
  const pink = meta("111S103");
  assert.equal(pink.image, "image-2");
  assert.equal(pink.price, 1002);
  assert.match(pink.title, /Dusty Pink/);
  assert.equal(pink.jsonLd.sku, "111S103");
  assert.equal(pink.jsonLd.offers.hasMerchantReturnPolicy.merchantReturnDays, 2);
  assert.equal(pink.canonical, "https://aaraah.in/products/temple");
  assert.equal(meta("dusty-pink").image, "image-1");
  assert.equal(meta("unknown").image, "image-0");
  assert.equal(meta(null).canonical, pink.canonical);
});

const redirect = read("index.html").match(/<script>([^]*?aaraah_apex_attempt[^]*?)<\/script>/)[1];
function visit(url, store) {
  let result = null;
  const location = Object.assign(new URL(url), { replace: value => { result = value; } });
  vm.runInNewContext(redirect, { window: { location }, sessionStorage: store });
  return result;
}
test("www fallback keeps exact path, query and hash and stops a reverse redirect", () => {
  const state = new Map();
  const store = { getItem: key => state.get(key), setItem: (key, value) => state.set(key, value) };
  const url = "https://www.aaraah.in/products/temple?variant=111S102&utm_source=a%20b#reviews";
  assert.equal(visit(url, store), url.replace("www.", ""));
  assert.equal(visit(url, store), null);
  assert.equal(visit("https://www.aaraah.in/contact", store), "https://aaraah.in/contact");
});
test("leave account, checkout, other domains and blocked storage alone", () => {
  for (const path of ["/admin", "/checkout", "/login", "/account/orders", "/api/product"]) {
    assert.equal(visit("https://www.aaraah.in" + path, { getItem() {}, setItem() {} }), null);
  }
  for (const host of ["aaraah.in", "www.aaraah.in.example.com"]) {
    assert.equal(visit("https://" + host + "/", { getItem() {}, setItem() {} }), null);
  }
  assert.equal(visit("https://www.aaraah.in/", { getItem() { throw Error("blocked"); } }), null);
});
test("published terms agree across customer surfaces", () => {
  for (const file of ["LegalPage", "InfoPage", "ProductPage", "CheckoutPage"]) {
    const content = read("src/pages/" + file + ".tsx");
    assert.match(content, /48 hours/);
    assert.match(content, /4–6/);
    assert.doesNotMatch(content, /7-day return|within 7 days|5–7/);
  }
  assert.match(read("supabase/functions/send-shipped-email/index.ts"), /4–6 calendar days after dispatch/);
});

test("customer sitemap is public, order lookup stays protected and out of XML", () => {
  const routes = read("src/App.tsx");
  const xml = read("api/sitemap.js");
  assert.match(xml, /"\/sitemap"/);
  assert.doesNotMatch(xml, /track-order/);
  assert.match(routes, /path="sitemap"/);
  assert.match(routes, /<Route element=\{<ProtectedRoute \/>\}>\s*([^]*?)path="track-order"/);
  assert.match(read("src/components/ui/SEO.tsx"), /"\/track-order"/);
  assert.equal(visit("https://www.aaraah.in/sitemap", {getItem(){},setItem(){}}), "https://aaraah.in/sitemap");
});
