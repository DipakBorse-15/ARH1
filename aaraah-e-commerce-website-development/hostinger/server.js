// AARAAH on Hostinger (Node.js web app). Image resizing is optional and falls back to the original photo.
//
// What this one small server does (it replaced Vercel):
//   1. Serves the built website from ../dist and gives every other page the index.html (so refresh never 404s).
//   2. /sitemap.xml, /feed.xml and link-preview bots on /products/:slug -> the existing ../api/*.js code, unchanged.
//      Results are remembered for a few minutes, so bots cannot make Supabase work (and send data) again and again.
//   2b. /data/products-feed -> the product cards for Home / category / "similar" strips. Supabase is asked at most once
//      every 2 minutes for ALL visitors together (not once per visitor), so traffic growth cannot grow Supabase egress.
//   3. /img/<bucket>/<file>  -> the photo from Supabase Storage, kept on THIS server's disk after the first visit.
//      Each photo leaves Supabase only once, so Supabase "egress" stops growing with traffic.
//   4. Canonicalise only explicit www requests. Hostinger handles HTTPS.
//
// Start command on Hostinger:  node hostinger/server.js      (Build command: npm run build)
import { apexLocation, sizedPhoto, categoryCovers } from "./storefront.js";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { categorySeoTitle, listingSeoDescription } from "../api/_lib/seoText.js";
import { fetchProductMeta, selectProductMeta } from "../api/_lib/productMeta.js";
import { sbHeaders } from "../api/_lib/sbHeaders.js";
import { readImageBody, imageUnavailable } from "./imageResponse.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(HERE, "..");
const DIST = path.join(APP_ROOT, "dist");
const PORT = Number(process.env.PORT) || 3000;

const SUPABASE_URL = String(process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const STORAGE_PREFIX = `${SUPABASE_URL}/storage/v1/object/public/`;
const BUCKETS = new Set(["product-images", "category-images", "collection-images", "hero-images", "site-images"]);

const IMG_CACHE_DIR = process.env.IMG_CACHE_DIR || path.join(APP_ROOT, ".img-cache");
const IMG_CACHE_MAX_BYTES = (Number(process.env.IMG_CACHE_MAX_MB) || 800) * 1024 * 1024;
const IMG_MAX_BYTES = 20 * 1024 * 1024; // one photo bigger than this is never proxied
const YEAR = 31536000;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".map": "application/json",
};
const COMPRESSIBLE = new Set([".html", ".js", ".mjs", ".css", ".json", ".webmanifest", ".xml", ".txt", ".svg", ".map"]);

const log = (...a) => console.log(new Date().toISOString(), ...a);

/* ------------------------------------------------------------------ */
/* 0. Security headers (every response)                                */
/* ------------------------------------------------------------------ */
// CSP_MODE (hPanel -> Environment variables): "enforce" (default) | "report-only" | "off".
// If a page ever breaks because of the policy, set CSP_MODE=report-only and the site works again after the redeploy.
const CSP_MODE = String(process.env.CSP_MODE || "enforce").trim().toLowerCase();
let SUPABASE_ORIGIN = "";
let SUPABASE_WSS = "";
try {
  const u = new URL(SUPABASE_URL);
  SUPABASE_ORIGIN = u.origin;
  SUPABASE_WSS = `wss://${u.host}`;
} catch {
  /* not configured: only 'self' is allowed */
}
const CSP = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'self'",
  // inline: the small route-restore snippet in index.html + Google Analytics / Meta Pixel start-up code
  "script-src 'self' 'unsafe-inline' https://checkout.razorpay.com https://www.googletagmanager.com https://*.google-analytics.com https://connect.facebook.net",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
  `connect-src 'self' ${SUPABASE_ORIGIN} ${SUPABASE_WSS} https://api.razorpay.com https://lumberjack.razorpay.com https://lumberjack-cx.razorpay.com https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com https://*.g.doubleclick.net https://www.google.com https://www.facebook.com https://connect.facebook.net`.replace(/\s+/g, " ").trim(),
  "frame-src https://api.razorpay.com https://checkout.razorpay.com https://www.googletagmanager.com https://www.facebook.com https://td.doubleclick.net",
  "worker-src 'self'",
  "manifest-src 'self'",
  "report-uri /csp-report",
].join("; ");
const CSP_HEADER = CSP_MODE === "off" ? null : CSP_MODE === "report-only" ? "Content-Security-Policy-Report-Only" : "Content-Security-Policy";

function applySecurityHeaders(res) {
  res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), usb=(), bluetooth=()");
  if (CSP_HEADER) res.setHeader(CSP_HEADER, CSP);
}

// Browsers report blocked things to /csp-report. Only a short line goes to the log (at most 20 a minute).
let cspLog = { at: 0, n: 0 };
function handleCspReport(req, res) {
  let size = 0;
  let text = "";
  req.on("data", (c) => {
    size += c.length;
    if (size <= 8192) text += c.toString("utf8");
  });
  req.on("end", () => {
    const now = Date.now();
    if (now - cspLog.at > 60_000) cspLog = { at: now, n: 0 };
    if (++cspLog.n <= 20) log("csp-report", text.slice(0, 400).replace(/\s+/g, " "));
    res.writeHead(204, { "Cache-Control": "no-store" });
    res.end();
  });
  req.on("error", () => res.destroy());
}

/* ------------------------------------------------------------------ */
/* 0b. Limits that protect Supabase (egress / request count)           */
/* ------------------------------------------------------------------ */
// "Miss" = a photo that is not on this server's disk yet, so Supabase has to be asked. Real visitors cause few misses
// (each photo only once). Excess uncached requests receive a retryable response rather than bypassing the egress protection.
const MISS_PER_IP_PER_MIN = Number(process.env.IMG_MISS_PER_IP_MIN) || 90;
const MISS_GLOBAL_PER_MIN = Number(process.env.IMG_MISS_GLOBAL_MIN) || 900;
const MAX_IMAGE_DOWNLOADS = 12;
const missByIp = new Map(); // ip -> { at, n }
let missGlobal = { at: 0, n: 0 };
function clientIp(req) {
  // The LAST address in x-forwarded-for was added by the proxy in front of us (the first one can be faked by the visitor).
  const parts = String(req.headers["x-forwarded-for"] || "").split(",").map((x) => x.trim()).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : (req.socket && req.socket.remoteAddress) || "?";
}
function missAllowed(req) {
  const now = Date.now();
  if (now - missGlobal.at > 60_000) missGlobal = { at: now, n: 0 };
  if (++missGlobal.n > MISS_GLOBAL_PER_MIN) return false;
  const ip = clientIp(req);
  let b = missByIp.get(ip);
  if (!b || now - b.at > 60_000) {
    if (missByIp.size >= 5000) missByIp.clear();
    b = { at: now, n: 0 };
    missByIp.set(ip, b);
  }
  return ++b.n <= MISS_PER_IP_PER_MIN;
}
// A photo address that Supabase said "does not exist" is remembered for 2 minutes.
const notFoundUntil = new Map(); // cache key -> expiry ms
function rememberNotFound(key) {
  if (notFoundUntil.size >= 2000) notFoundUntil.delete(notFoundUntil.keys().next().value);
  notFoundUntil.set(key, Date.now() + 120_000);
}

/* ------------------------------------------------------------------ */
/* 1. The three small functions in api/*.js, run as they are          */
/* ------------------------------------------------------------------ */
const handlers = {};
async function loadHandler(name) {
  if (!handlers[name]) {
    const mod = await import(pathToFileURL(path.join(APP_ROOT, "api", `${name}.js`)).href);
    handlers[name] = mod.default;
  }
  return handlers[name];
}

const BOT_UA = /(whatsapp|facebookexternalhit|facebot|twitterbot|telegrambot|linkedinbot|slackbot|discordbot|pinterest|skypeuripreview)/i;

// Answers are remembered in memory: sitemap/feed 15 min, product preview 5 min. If Supabase fails, the older answer is reused.
const apiCache = new Map(); // key -> { at, ttl, status, headers, body }
const API_CACHE_MAX = 500;

function captureResponse() {
  const r = {
    statusCode: 200,
    headers: {},
    body: "",
    setHeader(k, v) {
      r.headers[k] = v;
    },
    status(c) {
      r.statusCode = c;
      return r;
    },
    send(b) {
      r.body = b == null ? "" : b;
      return r;
    },
  };
  return r;
}

// Link-preview lookups that are not in the cache cost one Supabase call each. A fake "bot" asking for random
// product addresses must not be able to make unlimited calls: at most 60 new lookups a minute (real previews are far fewer).
let lookupWindow = { at: 0, n: 0 };
function productLookupAllowed() {
  const now = Date.now();
  if (now - lookupWindow.at > 60_000) lookupWindow = { at: now, n: 0 };
  return ++lookupWindow.n <= 60;
}

async function runApi(name, key, query, ttlMs, req, res) {
  const now = Date.now();
  const hit = apiCache.get(key);
  let out = hit && now - hit.at < hit.ttl ? hit : null;

  if (!out && name === "product" && !hit && !productLookupAllowed()) {
    res.writeHead(429, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "Retry-After": "60" });
    res.end("Too many requests");
    return;
  }

  if (!out) {
    try {
      const fn = await loadHandler(name);
      const cap = captureResponse();
      await fn({ query, method: req.method, headers: req.headers, url: req.url }, cap);
      if (cap.statusCode >= 500 && hit) {
        out = hit; // Supabase had a hiccup: keep showing the last good answer
      } else {
        out = { at: now, ttl: cap.statusCode === 200 ? ttlMs : 60_000, status: cap.statusCode, headers: cap.headers, body: cap.body };
        if (cap.statusCode < 500) {
          if (apiCache.size >= API_CACHE_MAX) apiCache.delete(apiCache.keys().next().value);
          apiCache.set(key, out);
        }
      }
    } catch (err) {
      log("api error", name, err && err.message);
      if (hit) out = hit;
      else {
        res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
        res.end("Temporarily unavailable");
        return;
      }
    }
  }

  const headers = { ...out.headers };
  // "s-maxage" was meant for Vercel's CDN; for browsers/bots use the same number as max-age.
  if (headers["Cache-Control"]) headers["Cache-Control"] = String(headers["Cache-Control"]).replace(/s-maxage=/g, "max-age=");
  res.writeHead(out.status, headers);
  res.end(req.method === "HEAD" ? undefined : out.body);
}

/* ------------------------------------------------------------------ */
/* 1b. /data/products-feed : product cards, asked from Supabase once   */
/*     per 2 minutes for everybody                                     */
/* ------------------------------------------------------------------ */
// KEEP IN SYNC with CARD_LITE_SELECT in src/services/products.ts
const FEED_SELECT =
  "id,brand,parent_sku,name,slug,category_id,collection_id,active,created_at," +
  "collection:collections(id,name,slug)," +
  "variants:product_variants(id,product_id,sku,color,color_group,color_hex,price,sale_price,discount_percent,discount_amount,stock_quantity,is_available,active,collection_id,sort_order,created_at,attributes,fabric_type,best_for," +
  "images:product_images(id,variant_id,url,thumb_url,alt_text,sort_order))";
const FEED_TTL_MS = 2 * 60_000;
let feedState = null; // { at, br, gz, raw }
let feedInflight = null;

async function buildFeed() {
  const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY;
  if (!SUPABASE_URL || !key) throw new Error("Supabase not configured");
  const out = [];
  for (let offset = 0; offset < 20000; offset += 1000) {
    const res = await fetch(
      `${SUPABASE_URL}/rest/v1/products?select=${encodeURIComponent(FEED_SELECT)}&active=eq.true&order=id.asc&limit=1000&offset=${offset}`,
      { headers: sbHeaders(key), signal: AbortSignal.timeout(20_000) }
    );
    if (!res.ok) throw new Error(`products ${res.status}`);
    const page = await res.json();
    out.push(...page);
    if (page.length < 1000) break;
  }
  // A card needs only the cover photo and the hover photo, so keep just the first two photos of each colour
  // (the product page loads its own full photo list). This makes the list the browser downloads much smaller.
  for (const p of out) {
    for (const v of p.variants || []) {
      if (Array.isArray(v.images)) {
        v.images = v.images.slice().sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)).slice(0, 2);
      }
    }
  }
  const raw = Buffer.from(JSON.stringify(out));
  return {
    at: Date.now(),
    raw,
    br: zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } }),
    gz: zlib.gzipSync(raw),
    products: out,
  };
}

async function serveFeed(req, res) {
  let st = feedState;
  if (!st || Date.now() - st.at >= FEED_TTL_MS) {
    try {
      if (!feedInflight) feedInflight = buildFeed().finally(() => (feedInflight = null));
      st = await feedInflight;
      feedState = st;
    } catch (err) {
      log("products-feed error:", err && err.message);
      // keep showing the last good copy if there is one; otherwise the browser falls back to asking Supabase itself
      if (!st) {
        res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
        res.end("Temporarily unavailable");
        return;
      }
    }
  }
  const accept = String(req.headers["accept-encoding"] || "");
  const useBr = /\bbr\b/.test(accept);
  const useGz = !useBr && /\bgzip\b/.test(accept);
  const body = useBr ? st.br : useGz ? st.gz : st.raw;
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "public, max-age=60",
    Vary: "Accept-Encoding",
    "Content-Length": body.length,
  };
  if (useBr) headers["Content-Encoding"] = "br";
  else if (useGz) headers["Content-Encoding"] = "gzip";
  res.writeHead(200, headers);
  res.end(req.method === "HEAD" ? undefined : body);
}

/* ------------------------------------------------------------------ */
/* 2. /img/<bucket>/<path>  : photo cache on this server's disk        */
/* ------------------------------------------------------------------ */
let cacheReady = false;
try {
  fs.mkdirSync(IMG_CACHE_DIR, { recursive: true });
  cacheReady = true;
} catch (err) {
  log("img cache folder could not be created, photos will be served without persistent caching:", err.message);
}

const inflight = new Map(); // cache key -> Promise (many visitors asking for the same new photo = one download)

function cachePaths(key) {
  const h = crypto.createHash("sha1").update(key).digest("hex");
  return { body: path.join(IMG_CACHE_DIR, `${h}.bin`), meta: path.join(IMG_CACHE_DIR, `${h}.json`), hash: h };
}

function readCached(key) {
  if (!cacheReady) return null;
  const p = cachePaths(key);
  try {
    const meta = JSON.parse(fs.readFileSync(p.meta, "utf8"));
    const stat = fs.statSync(p.body);
    if (stat.size !== meta.size) return null;
    return { ...p, type: meta.type, size: meta.size };
  } catch {
    return null;
  }
}

async function downloadToCache(key, upstreamUrl) {
  const upstream = await fetch(upstreamUrl, { signal: AbortSignal.timeout(20_000), redirect: "error" });
  if (upstream.status === 404 || upstream.status === 400) return { notFound: true };
  if (!upstream.ok) throw new Error(`upstream ${upstream.status}`);
  const type = String(upstream.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (!type.startsWith("image/")) throw new Error(`not an image: ${type}`);
  const buf = await readImageBody(upstream, IMG_MAX_BYTES);
  return storeImage(key, type, buf);
}

function storeImage(key, type, buf) {
  const p = cachePaths(key);
  const entry = { ...p, type, size: buf.length, buf };
  if (cacheReady) {
    try {
      const tmp = `${p.body}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, buf);
      fs.renameSync(tmp, p.body);
      fs.writeFileSync(p.meta, JSON.stringify({ type, size: buf.length, key }));
      scheduleTrim();
    } catch (err) {
      log("img cache write failed (serving without saving):", err.message);
    }
  }
  return entry;
}

// Keep the cache folder under the size limit: when too big, delete the least recently used photos.
let trimTimer = null;
function scheduleTrim() {
  if (trimTimer) return;
  trimTimer = setTimeout(() => {
    trimTimer = null;
    try {
      const files = fs.readdirSync(IMG_CACHE_DIR).filter((f) => f.endsWith(".bin"));
      let total = 0;
      const rows = files.map((f) => {
        const st = fs.statSync(path.join(IMG_CACHE_DIR, f));
        total += st.size;
        return { f, size: st.size, t: st.atimeMs > st.mtimeMs ? st.atimeMs : st.mtimeMs };
      });
      if (total <= IMG_CACHE_MAX_BYTES) return;
      rows.sort((a, b) => a.t - b.t);
      for (const r of rows) {
        if (total <= IMG_CACHE_MAX_BYTES * 0.9) break;
        const base = r.f.slice(0, -4);
        fs.rmSync(path.join(IMG_CACHE_DIR, `${base}.bin`), { force: true });
        fs.rmSync(path.join(IMG_CACHE_DIR, `${base}.json`), { force: true });
        total -= r.size;
      }
    } catch (err) {
      log("img cache trim failed:", err.message);
    }
  }, 5000);
  trimTimer.unref();
}

async function serveImage(req, res, pathname, width) {
  // pathname = /img/<bucket>/<file path>
  const rest = pathname.slice("/img/".length);
  const slash = rest.indexOf("/");
  const bucket = slash > 0 ? rest.slice(0, slash) : "";
  const filePart = slash > 0 ? rest.slice(slash + 1) : "";
  let decoded = "";
  try {
    decoded = decodeURIComponent(filePart);
  } catch {
    decoded = "";
  }
  const bad = !SUPABASE_URL || !BUCKETS.has(bucket) || !decoded || decoded.split("/").some((s) => s === ".." || s === ".") || decoded.includes("\\") || decoded.includes("\0");
  if (bad) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
    res.end("Not found");
    return;
  }

  const upstreamUrl = `${STORAGE_PREFIX}${bucket}/${filePart}`;
  const key = `${bucket}/${decoded}`;

  const sizeKey = [144, 320, 400, 720, 800].includes(width) ? "webp-v1:" + width + ":" + key : "";
  const resized = sizeKey && readCached(sizeKey);
  let entry = resized || readCached(key);
  const hit = !!entry;
  if (!entry) {
    const nf = notFoundUntil.get(key);
    if (nf && nf > Date.now()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=120" });
      res.end("Not found");
      return;
    }
    if (!inflight.has(key) && (inflight.size >= MAX_IMAGE_DOWNLOADS || !missAllowed(req))) {
      imageUnavailable(res, 429);
      return;
    }
    try {
      let p = inflight.get(key);
      if (!p) {
        p = downloadToCache(key, upstreamUrl).finally(() => inflight.delete(key));
        inflight.set(key, p);
      }
      entry = await p;
    } catch (err) {
      // A direct redirect would bypass the proxy's quota and size protections.
      log("img proxy upstream unavailable:", err && err.message);
      imageUnavailable(res, 503);
      return;
    }
    if (entry.notFound) {
      rememberNotFound(key);
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=300" });
      res.end("Not found");
      return;
    }
  }

  if (sizeKey && !resized) {
    entry = await sizedPhoto(entry, width, sizeKey, storeImage);
  }
  const etag = `"${entry.hash}-${entry.size}"`;
  const headers = {
    "Content-Type": entry.type,
    "Cache-Control": `public, max-age=${YEAR}, immutable`, // every upload gets a new file name, so a photo never changes
    ETag: etag,
    "X-Content-Type-Options": "nosniff",
    "X-Img-Cache": hit ? "HIT" : "MISS",
  };
  if (req.headers["if-none-match"] === etag) {
    res.writeHead(304, headers);
    res.end();
    return;
  }
  headers["Content-Length"] = entry.size;
  res.writeHead(200, headers);
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  if (entry.buf) {
    res.end(entry.buf);
    return;
  }
  const stream = fs.createReadStream(entry.body);
  stream.on("error", () => res.destroy());
  stream.pipe(res);
}

/* ------------------------------------------------------------------ */
/* 3. The website files (dist/)                                        */
/* ------------------------------------------------------------------ */
const zipCache = new Map(); // file -> { mtime, br, gz }

function sendFile(req, res, file, stat, ext, opts = {}) {
  const type = MIME[ext] || "application/octet-stream";
  const headers = { "Content-Type": type, "X-Content-Type-Options": "nosniff" };
  const base = path.basename(file);
  if (opts.immutable) headers["Cache-Control"] = `public, max-age=${YEAR}, immutable`;
  else if (ext === ".html" || base === "pwa-admin-sw.js" || base === "sw.js") headers["Cache-Control"] = "no-cache";
  else if (base === "robots.txt" || ext === ".webmanifest" || ext === ".xml") headers["Cache-Control"] = "public, max-age=3600";
  else headers["Cache-Control"] = "public, max-age=86400";
  headers.ETag = `W/"${stat.size}-${Math.floor(stat.mtimeMs)}"`;
  headers.Vary = "Accept-Encoding";

  if (req.headers["if-none-match"] === headers.ETag) {
    res.writeHead(304, headers);
    res.end();
    return;
  }

  const accept = String(req.headers["accept-encoding"] || "");
  if (COMPRESSIBLE.has(ext) && stat.size > 512 && stat.size < 8 * 1024 * 1024 && /\b(br|gzip)\b/.test(accept)) {
    let z = zipCache.get(file);
    if (!z || z.mtime !== stat.mtimeMs) {
      const raw = fs.readFileSync(file);
      z = {
        mtime: stat.mtimeMs,
        br: zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } }),
        gz: zlib.gzipSync(raw, { level: 9 }),
      };
      zipCache.set(file, z);
    }
    const useBr = /\bbr\b/.test(accept);
    headers["Content-Encoding"] = useBr ? "br" : "gzip";
    const body = useBr ? z.br : z.gz;
    headers["Content-Length"] = body.length;
    res.writeHead(200, headers);
    res.end(req.method === "HEAD" ? undefined : body);
    return;
  }

  headers["Content-Length"] = stat.size;
  res.writeHead(200, headers);
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  const stream = fs.createReadStream(file);
  stream.on("error", () => res.destroy());
  stream.pipe(res);
}

/* The page's canonical link must already be in the HTML Google first downloads (the site only adds it with
   JavaScript, which Google runs later). One address per page: the query part (?variant=, ?color=, ...) is dropped,
   so every colour of a design points at /products/<design>. */
const SITE_URL = "https://aaraah.in";
const CANONICAL_PATH =
  /^\/(?:products\/[^/]+|category\/[^/]+(?:\/all)?|collection\/[^/]+|about|contact|faq|sitemap|privacy-policy|terms-and-conditions|returns-and-refunds|shipping-policy)?\/?$/;
const escAttr = (s) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
let indexCache = { mtime: 0, raw: "" };

function readIndexHtml() {
  if (Date.now() - homeShare.at > 5 * 60_000) refreshHomeShare();
  const file = path.join(DIST, "index.html");
  const stat = fs.statSync(file);
  if (indexCache.mtime !== stat.mtimeMs) indexCache = { mtime: stat.mtimeMs, raw: fs.readFileSync(file, "utf8") };
  if (homeShare.bars == null) return indexCache.raw;
  return indexCache.raw.replace('<html lang="en">', `<html lang="en" data-bars="${homeShare.bars}"${homeShare.poppins ? ' data-font="Poppins"' : ""}>`);
}

/* Home page share image (Admin -> Home Editor -> Social Links). Link-preview bots do not run JavaScript, so the picture
   is written into the home page's HTML. Read from Supabase at most once in 5 minutes, in the background: a visitor's
   request never waits for it, and any failure simply keeps the logo. */
let homeShare = { bars: null, url: "", preload: [], at: 0, busy: false };
function refreshHomeShare() {
  const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY;
  if (homeShare.busy || !SUPABASE_URL || !key) return;
  homeShare.busy = true;
  const get = (path) =>
    fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
      headers: sbHeaders(key),
      signal: AbortSignal.timeout(4000),
    }).then((r) => (r.ok ? r.json() : []));
  const publicPrefix = `${SUPABASE_URL.replace(/\/+$/, "")}/storage/v1/object/public/`;
  // Same address the page itself uses for a photo (see src/lib/imgProxy.ts), so the browser reuses the early download.
  const toImg = (u) => (typeof u === "string" && u.startsWith(publicPrefix) && u.length < 600 ? `/img/${u.slice(publicPrefix.length)}` : "");
  Promise.all([
    get("site_settings?select=og_image_url,font_family,announcement_active,announcement_text,announcement2_active,announcement2_text&id=eq.true").catch(() => []),
    get("collections?select=image,mobile_image&active=eq.true&order=sort_order.asc,name.asc&limit=1").catch(() => []),
  ])
    .then(([rows, cols]) => {
      const u = rows && rows[0] && typeof rows[0].og_image_url === "string" ? rows[0].og_image_url.trim() : "";
      const settings = rows?.[0];
      if (settings) {
        homeShare.poppins = settings.font_family === "Poppins";
        homeShare.bars = ["announcement", "announcement2"].filter(name =>
          settings[name + "_active"] && settings[name + "_text"]).length;
      }
      homeShare.url = /^https:\/\//i.test(u) && u.length < 600 ? u : "";
      const links = [];
      if (process.env.VITE_IMG_PROXY === "1" && Array.isArray(cols)) {
        for (const c of cols) {
          const small = toImg(c.mobile_image || c.image);
          const mobile = small && !/[?#]/.test(small) ? small + "?w=400" : small;
          const desktop = toImg(c.image || c.mobile_image);
          if (mobile && desktop && mobile === desktop) links.push({ href: mobile, media: "" });
          else {
            if (mobile) links.push({ href: mobile, media: "(max-width: 639px)" });
            if (desktop) links.push({ href: desktop, media: "(min-width: 640px)" });
          }
        }
      }
      homeShare.preload = links;
    })
    .catch(() => {})
    .finally(() => {
      homeShare.at = Date.now();
      homeShare.busy = false;
    });
}
function withHomeShareImage(html, clean) {
  if (clean !== "/") return html;
  let out = html;
  if (homeShare.url) {
    const u = escAttr(homeShare.url);
    out = out
      .replace(/(<meta property="og:image" content=")[^"]*(")/, (_m, a, b) => `${a}${u}${b}`)
      .replace(/(<meta name="twitter:image" content=")[^"]*(")/, (_m, a, b) => `${a}${u}${b}`);
  }
  if (homeShare.preload.length) {
    // Start the first collection photo while the HTML is still being read.
    const tags = homeShare.preload
      .map((l) => `  <link rel="preload" as="image" data-home-cover href="${escAttr(l.href)}"${l.media ? ` media="${l.media}"` : ""} fetchpriority="high" />`)
      .join("\n");
    out = out.replace(/<meta name="viewport"[^>]*>/, tag => tag + "\n" + tags);
  }
  return out;
}

const INFO_METADATA = {
  "/about": ["About Us", "Aaraah is an Indian ethnic wear label from Surat."],
  "/contact": ["Contact Us", "We are happy to help with orders, products or anything else."],
  "/faq": ["Frequently Asked Questions", "Quick answers about ordering, payment, delivery and returns."],
  "/sitemap": ["Sitemap", "Browse AARAAH by category, collection, fabric or occasion and find customer support."],
  "/shipping-policy": ["Shipping Policy", "This policy explains how Aaraah ships orders within India."],
  "/returns-and-refunds": ["Cancellation & Refund Policy", "Learn how to cancel an Aaraah order, when you can return an item, and how refunds are paid."],
  "/privacy-policy": ["Privacy Policy", "Read what information Aaraah collects and how it is used when you visit aaraah.in."],
  "/terms-and-conditions": ["Terms & Conditions", "Read the terms that apply when you use the Aaraah website or place an order."],
};

const taxonomySeo = new Map();
async function getTaxonomySeo(table, slug) {
  const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY;
  if (!key || !SUPABASE_URL) return null;
  let hit = taxonomySeo.get(table);
  if (!hit || Date.now() >= hit.expires) {
    const previous = hit?.rows || new Map();
    hit = { rows: previous, expires: Date.now() + 60_000, pending: null };
    taxonomySeo.set(table, hit);
    hit.pending = fetch(`${SUPABASE_URL}/rest/v1/${table}?select=id,slug,name,description&active=eq.true&order=slug`, {
      headers: sbHeaders(key), signal: AbortSignal.timeout(1000),
    })
      .then(async (response) => {
        if (!response.ok) return;
        const rows = await response.json();
        if (!Array.isArray(rows)) return;
        hit.rows = new Map(rows.map((row) => [row.slug, row]));
        hit.expires = Date.now() + 5 * 60_000;
      })
      .catch(() => {})
      .finally(() => { hit.pending = null; });
  }
  // On a cold start wait for one shared, bounded fetch. On refresh serve the last good rows.
  if (!hit.rows.size && hit.pending) await hit.pending;
  return hit.rows.get(slug) || null;
}

async function withPageMetadata(html, clean) {
  if (clean === "/") return html;
  const taxonomy = /^\/(category|collection)\/([^/]+)(\/all)?$/.exec(clean);
  let details = INFO_METADATA[clean];
  if (taxonomy) {
    const [, kind, slug, all] = taxonomy;
    const row = await getTaxonomySeo(kind === "category" ? "categories" : "collections", slug);
    if (row) {
      if (kind === "category" && all && process.env.VITE_IMG_PROXY === "1" &&
          feedState && Date.now() - feedState.at < FEED_TTL_MS) {
        const covers = categoryCovers(feedState.products, row.id, STORAGE_PREFIX);
        const tags = covers.map(src => {
          const url = escAttr(src);
          return `<link rel="preload" as="image" data-category-cover="${escAttr(slug)}" href="${url}?w=400" imagesrcset="${url}?w=320 320w, ${url}?w=400 400w" imagesizes="(max-width: 639px) calc(50vw - 24px), 400px" fetchpriority="high" />`;
        });
        html = html.replace(/<meta name="viewport"[^>]*>/, tag => [tag, ...tags].join("\n"));
      }
      const name = row.name;
      const title = kind === "category" && !all ? categorySeoTitle(name) : name;
      details = [title, listingSeoDescription(name, row.description)];
    }
  }
  const setMeta = (output, tag, content) => output.replace(
    new RegExp(`(<meta\\s+(?:name|property)="${tag}"\\s+content=")[^"]*(")`, "i"),
    (_match, start, end) => `${start}${escAttr(content)}${end}`,
  );
  let output = setMeta(html, "og:url", SITE_URL + clean);
  if (!details) return output;

  const [shortTitle, description] = details;
  const title = /aaraah/i.test(shortTitle) ? shortTitle : `${shortTitle} | Aaraah`;
  const plain = description.replace(/\s+/g, " ").trim();
  const cut = plain.slice(0, 157);
  const lastSpace = cut.lastIndexOf(" ");
  const desc = plain.length <= 160 ? plain : `${(lastSpace > 100 ? cut.slice(0, lastSpace) : cut).replace(/[\s,.;:-]+$/, "")}…`;
  output = output.replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${escAttr(title)}</title>`);
  output = setMeta(output, "description", desc);
  output = setMeta(output, "og:title", title);
  output = setMeta(output, "og:description", desc);
  return output.replace("</head>", () =>
    `  <meta name="twitter:title" content="${escAttr(title)}" />\n  <meta name="twitter:description" content="${escAttr(desc)}" />\n</head>`);
}

/** Sends index.html with the canonical link added. Returns false when this address should get the plain file. */
async function sendIndexWithCanonical(req, res, pathname) {
  if (!CANONICAL_PATH.test(pathname)) return false;
  let html;
  try {
    html = readIndexHtml();
  } catch {
    return false;
  }
  if (/rel=["']canonical["']/i.test(html) || !html.includes("</head>")) return false;
  const clean = pathname.length > 1 ? pathname.replace(/\/+$/, "") : "/";
  const metadata = await withPageMetadata(withHomeShareImage(html, clean), clean);
  const withLink = metadata.replace("</head>", () => `  <link rel="canonical" href="${escAttr(SITE_URL + clean)}" />\n</head>`);
  const headers = {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-cache",
    "X-Content-Type-Options": "nosniff",
    Vary: "Accept-Encoding",
  };
  const accept = String(req.headers["accept-encoding"] || "");
  let body = Buffer.from(withLink, "utf8");
  if (/\bbr\b/.test(accept)) {
    body = zlib.brotliCompressSync(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } });
    headers["Content-Encoding"] = "br";
  } else if (/\bgzip\b/.test(accept)) {
    body = zlib.gzipSync(body, { level: 6 });
    headers["Content-Encoding"] = "gzip";
  }
  headers["Content-Length"] = body.length;
  res.writeHead(200, headers);
  res.end(req.method === "HEAD" ? undefined : body);
  return true;
}


/* ------------------------------------------------------------------ */
/* 3b. Product pages: title, description, price and structured data   */
/*     are written into the HTML for EVERY visitor (and Google)        */
/* ------------------------------------------------------------------ */
// Until now Google got an empty page and had to run JavaScript to learn what a product is. Now the first HTML already
// says it. Everybody gets the same HTML (no special treatment of Googlebot), and the website replaces it with the same
// facts after loading. Old product addresses (old_slugs) answer with a real 301 to the new address.
// Switch off (if ever needed): hPanel -> Environment variables -> SEO_INJECT = off.
const SEO_INJECT = String(process.env.SEO_INJECT || "on").trim().toLowerCase() !== "off";
const productMetaCache = new Map(); // slug -> { at, data }
const productMetaInflight = new Map(); // slug -> Promise
const PRODUCT_META_MAX = 500;

async function getProductMeta(slug) {
  const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY;
  if (!SUPABASE_URL || !key || !slug || slug.length > 200) return null;
  const now = Date.now();
  const hit = productMetaCache.get(slug);
  if (hit && now - hit.at < (hit.data.type === "ok" ? 5 * 60_000 : 60_000)) return hit.data;
  if (productMetaInflight.has(slug)) return productMetaInflight.get(slug);
  if (!hit && !productLookupAllowed()) return null; // same limit as link previews: fake addresses cannot make Supabase work
  const job = (async () => {
    try {
      const data = await fetchProductMeta(SUPABASE_URL, key, slug);
      if (productMetaCache.size >= PRODUCT_META_MAX) productMetaCache.delete(productMetaCache.keys().next().value);
      productMetaCache.set(slug, { at: Date.now(), data });
      return data;
    } catch (err) {
      log("product meta error", slug, err && err.message);
      return hit ? hit.data : null; // Supabase hiccup: the last good answer, or the normal page
    } finally {
      productMetaInflight.delete(slug);
    }
  })();
  productMetaInflight.set(slug, job);
  return job;
}

function injectProductHead(html, d) {
  if (!html.includes("</head>")) return null;
  const e = escAttr;
  let out = html
    .replace(/<title>[\s\S]*?<\/title>/i, "")
    .replace(/<meta\s[^>]*?(?:name|property)\s*=\s*["'](?:description|og:[^"']+|twitter:[^"']+)["'][^>]*>/gi, "")
    .replace(/<link\s[^>]*?rel\s*=\s*["']canonical["'][^>]*>/gi, "");
  const image = d.image || `${SITE_URL}/icon-512.png`;
  const prefix = SUPABASE_URL.replace(/\/+$/, "") + "/storage/v1/object/public/";
  const preload = process.env.VITE_IMG_PROXY === "1" && SUPABASE_URL && d.image?.startsWith(prefix)
    ? `<link rel="preload" as="image" data-product-cover data-design="${e(d.slug)}" data-variant="${e(d.jsonLd.sku || "")}" href="/img/${e(d.image.slice(prefix.length))}" fetchpriority="high" />` : "";
  if (preload) {
    const tags = /[?#]/.test(d.image) ? preload : [
      preload.replace('href="', 'media="(max-width: 767px)" href="').replace('" fetchpriority=', '?w=720" fetchpriority='),
      preload.replace('href="', 'media="(min-width: 768px)" href="'),
    ].join("\n");
    out = out.replace(/<meta name="viewport"[^>]*>/, tag => tag + "\n" + tags);
  }
  const head = [
    `<title>${e(d.title)}</title>`,
    `<meta name="description" content="${e(d.description)}" />`,
    `<link rel="canonical" href="${e(d.canonical)}" />`,
    `<meta property="og:site_name" content="AARAAH" />`,
    `<meta property="og:type" content="product" />`,
    `<meta property="og:title" content="${e(d.title)}" />`,
    `<meta property="og:description" content="${e(d.description)}" />`,
    `<meta property="og:url" content="${e(d.canonical)}" />`,
    `<meta property="og:image" content="${e(image)}" />`,
    d.price != null ? `<meta property="product:price:amount" content="${e(d.price)}" />` : "",
    d.price != null ? `<meta property="product:price:currency" content="INR" />` : "",
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${e(d.title)}" />`,
    `<meta name="twitter:description" content="${e(d.description)}" />`,
    `<meta name="twitter:image" content="${e(image)}" />`,
    // data-ssr-ld: the website removes this copy once it writes its own (so there is never a double).
    `<script type="application/ld+json" data-ssr-ld="1">${JSON.stringify(d.jsonLd).replace(/</g, "\\u003c")}</script>`,
  ]
    .filter(Boolean)
    .join("\n    ");
  out = out.replace("</head>", () => `    ${head}\n  </head>`);
  const plain = `<noscript><h1>${e(d.name)}</h1>${d.price != null ? `<p>Rs. ${e(d.price)}</p>` : ""}<p>${e(d.description)}</p></noscript>`;
  out = out.replace('<div id="root"></div>', (m) => m + plain);
  return out;
}

function sendHtml(req, res, html) {
  const headers = {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-cache",
    "X-Content-Type-Options": "nosniff",
    Vary: "Accept-Encoding",
  };
  const accept = String(req.headers["accept-encoding"] || "");
  let body = Buffer.from(html, "utf8");
  if (/\bbr\b/.test(accept)) {
    body = zlib.brotliCompressSync(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } });
    headers["Content-Encoding"] = "br";
  } else if (/\bgzip\b/.test(accept)) {
    body = zlib.gzipSync(body, { level: 6 });
    headers["Content-Encoding"] = "gzip";
  }
  headers["Content-Length"] = body.length;
  res.writeHead(200, headers);
  res.end(req.method === "HEAD" ? undefined : body);
}

/** Returns true when it answered. False = serve the page the usual way (unknown product, Supabase trouble, ...). */
async function serveProductPage(req, res, rawSlug, search) {
  let slug = rawSlug;
  try {
    slug = decodeURIComponent(rawSlug);
  } catch {
    /* keep raw */
  }
  const data = await getProductMeta(slug);
  if (!data) return false;
  if (data.type === "redirect") {
    res.writeHead(301, { Location: `/products/${encodeURIComponent(data.slug)}${search || ""}`, "Cache-Control": "public, max-age=3600" });
    res.end();
    return true;
  }
  if (data.type !== "ok") return false;
  let html;
  try {
    html = readIndexHtml();
  } catch {
    return false;
  }
  const selected = selectProductMeta(data, new URLSearchParams(search).get("variant"));
  const out = injectProductHead(html, selected);
  if (!out) return false;
  sendHtml(req, res, out);
  return true;
}

async function serveStatic(req, res, pathname) {
  let rel = "";
  try {
    rel = decodeURIComponent(pathname);
  } catch {
    rel = pathname;
  }
  const target = path.normalize(path.join(DIST, rel));
  if (target !== DIST && !target.startsWith(DIST + path.sep)) {
    res.writeHead(403);
    res.end();
    return;
  }
  try {
    const stat = fs.statSync(target);
    if (stat.isFile()) {
      const ext = path.extname(target).toLowerCase();
      sendFile(req, res, target, stat, ext, { immutable: rel.startsWith("/assets/") });
      return;
    }
  } catch {
    /* not a file: fall through */
  }
  // A missing /assets/... file must be a real 404 (never the home page dressed up as a script).
  if (rel.startsWith("/assets/")) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
    res.end("Not found");
    return;
  }
  // Machine-readable files (/.well-known/..., and the like) that do not exist: a real 404, not the home page's HTML.
  if (rel.startsWith("/.well-known/")) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=300" });
    res.end("Not found");
    return;
  }
  // Every other address is a page of the single-page app.
  if (await sendIndexWithCanonical(req, res, pathname)) return;
  const indexFile = path.join(DIST, "index.html");
  try {
    sendFile(req, res, indexFile, fs.statSync(indexFile), ".html");
  } catch {
    res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
    res.end("Site is being built, please retry in a minute.");
  }
}

/* ------------------------------------------------------------------ */
/* 4. Router                                                           */
/* ------------------------------------------------------------------ */
const server = http.createServer(async (req, res) => {
  try {
    applySecurityHeaders(res);
    if ((req.url || "").length > 2048) {
      res.writeHead(414, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
      res.end("URI too long");
      return;
    }
    if (req.method === "POST" && (req.url || "").split("?")[0] === "/csp-report") {
      handleCspReport(req, res);
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { Allow: "GET, HEAD" });
      res.end();
      return;
    }
    const url = new URL(req.url || "/", "http://localhost");
    const pathname = url.pathname;

    if (pathname === "/healthz") {
      res.writeHead(200, { "Content-Type": "text/plain", "Cache-Control": "no-store" });
      res.end("ok");
      return;
    }

    // Never redirect based on the internal HTTP protocol behind the proxy.
    const target = process.env.WWW_REDIRECT === "off" ? null : apexLocation(req);
    if (target) {
      res.writeHead(301, { Location: target, "Cache-Control": "no-store" });
      res.end();
      return;
    }

    if (pathname === "/data/products-feed") {
      await serveFeed(req, res);
      return;
    }

    if (pathname.startsWith("/img/")) {
      await serveImage(req, res, pathname, Number(url.searchParams.get("w")));
      return;
    }

    const query = Object.fromEntries(url.searchParams.entries());

    if (pathname === "/sitemap.xml" || pathname === "/api/sitemap") {
      await runApi("sitemap", "sitemap", query, 15 * 60_000, req, res);
      return;
    }
    if (pathname === "/feed.xml" || pathname === "/api/feed") {
      await runApi("feed", "feed", query, 15 * 60_000, req, res);
      return;
    }
    if (pathname === "/api/product") {
      const q = { ...query };
      await runApi("product", `product:${q.slug || ""}:${q.variant || ""}`, q, 5 * 60_000, req, res);
      return;
    }
    const prod = /^\/products\/([^/]+)\/?$/.exec(pathname);
    if (prod && BOT_UA.test(String(req.headers["user-agent"] || ""))) {
      let slug = prod[1];
      try {
        slug = decodeURIComponent(slug);
      } catch {
        /* keep raw */
      }
      const q = { ...query, slug };
      await runApi("product", `product:${slug}:${q.variant || ""}`, q, 5 * 60_000, req, res);
      return;
    }
    if (prod && SEO_INJECT && (req.method === "GET" || req.method === "HEAD") && (await serveProductPage(req, res, prod[1], url.search))) return;
    if (pathname.startsWith("/api/")) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
      res.end("Not found");
      return;
    }

    if (/^\/(?:track-order|search)\/?$/.test(pathname)) {
      res.setHeader("X-Robots-Tag", "noindex, nofollow");
    }
    await serveStatic(req, res, pathname);
  } catch (err) {
    log("request error", req.url, err && err.message);
    if (!res.headersSent) res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
    res.end("Server error");
  }
});

/* ------------------------------------------------------------------ */
/* 5. Warm-up after every start / deploy                               */
/* ------------------------------------------------------------------ */
// A fresh deploy starts with an empty memory and possibly an empty photo cache, so the first visitors would wait for
// Supabase. Right after start we load the product list and fetch the cover photos of the newest colours through our own
// /img route (same cache path real visitors use). A photo already on disk costs nothing.
async function warmUp() {
  try {
    const st = await buildFeed();
    feedState = st;
    const variants = [];
    for (const p of st.products || []) for (const v of p.variants || []) if (v.active && v.images && v.images[0]) variants.push(v);
    variants.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    const urls = [];
    for (const v of variants.slice(0, 60)) {
      const u = v.images[0].thumb_url || v.images[0].url;
      if (u && u.startsWith(STORAGE_PREFIX)) urls.push(`/img/${u.slice(STORAGE_PREFIX.length)}?w=400`);
    }
    let next = 0;
    let done = 0;
    const worker = async () => {
      while (next < urls.length) {
        const u = urls[next++];
        try {
          const r = await fetch(`http://127.0.0.1:${PORT}${u}`, { signal: AbortSignal.timeout(20_000) });
          await r.arrayBuffer();
          done++;
        } catch {
          /* a photo that fails here is simply fetched on the first real visit */
        }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    log(`warm-up done: product list + ${done}/${urls.length} cover photos`);
  } catch (err) {
    log("warm-up skipped:", err && err.message);
  }
}

server.keepAliveTimeout = 65_000;
server.listen(PORT, () => {
  log(`AARAAH server on port ${PORT} | dist: ${DIST} | img cache: ${cacheReady ? IMG_CACHE_DIR : "off"} | supabase: ${SUPABASE_URL ? "set" : "NOT SET"}`);
  if (SUPABASE_URL && cacheReady) setTimeout(() => void warmUp(), 3000).unref();
  // Read the home page share image / first collection photos once at start, so even the first visitor gets them.
  if (SUPABASE_URL) refreshHomeShare();
});

process.on("unhandledRejection", (err) => log("unhandledRejection", err && err.message));
process.on("uncaughtException", (err) => log("uncaughtException", err && err.message));
