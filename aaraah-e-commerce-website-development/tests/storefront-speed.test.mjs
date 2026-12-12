import test from "node:test";
import assert from "node:assert/strict";
import { apexLocation, sizedPhoto } from "../hostinger/storefront.js";

const path = "/products/georgette-solid-embellished-temple-border-saree-111s101?variant=111S102&tag=a%2Bb&tag=c";
const visit = (host, method = "GET", forwarded, url = path) =>
  apexLocation({ method, url, headers: { host, "x-forwarded-host": forwarded } });

test("www redirects preserve variant, encoding and repeated query parameters", () => {
  assert.equal(visit("www.aaraah.in"), "https://aaraah.in" + path);
  assert.equal(visit("WWW.AARAAH.IN:443", "HEAD", "www.aaraah.in"), "https://aaraah.in" + path);
  assert.equal(visit("www.aaraah.in", "GET", undefined, "/"), "https://aaraah.in/");
});

test("apex, conflicting proxy hosts and writes are never redirected", () => {
  assert.equal(visit("aaraah.in"), null);
  assert.equal(visit("aaraah.in", "GET", "www.aaraah.in"), null);
  assert.equal(visit("www.aaraah.in", "GET", "aaraah.in"), null);
  assert.equal(visit("www.aaraah.in", "POST"), null);
  assert.equal(visit("www.aaraah.in.example"), null);
});

test("unsupported widths and unreadable inputs retain their original image", async () => {
  const entry = { type: "image/webp", buf: Buffer.from("invalid"), size: 7 };
  for (const w of [12, 0, 144, 4096]) {
    assert.equal(await sizedPhoto(entry, w, "bad", () => null), entry);
  }
});

test("overlapping thumbnail requests share one correctly sized WebP", async t => {
  const sharp = await import("sharp").then(m => m.default).catch(() => null);
  if (!sharp) return t.skip("optional image encoder absent");
  const buf = await sharp({ create: { width: 600, height: 800, channels: 3, background: "blue" } }).png().toBuffer();
  const entry = { type: "image/png", buf, size: buf.length };
  let saves = 0;
  const save = (key, type, data) => { saves++; return { key, type, buf: data }; };
  const [a, b] = await Promise.all([1, 2].map(() => sizedPhoto(entry, 144, "thumb", save)));
  assert.equal(saves, 1);
  assert.equal(a, b);
  assert.equal(a.type, "image/webp");
  assert.ok(a.buf.length < buf.length);
  const meta = await sharp(a.buf).metadata();
  assert.deepEqual([meta.width, meta.height], [144, 192]);
});
