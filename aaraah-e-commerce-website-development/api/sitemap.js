import { sbHeaders } from "./_lib/sbHeaders.js";
// Live sitemap built from the database, so new
// categories, collections and products are picked up without re-uploading anything.
// Served at /sitemap.xml (hostinger/server.js). If the database cannot be reached it answers 503
// (never a thin "static pages only" sitemap): Google retries later, and hostinger/server.js keeps
// serving its last good copy meanwhile.
const SITE = "https://aaraah.in";

const STATIC_PATHS = [
  "/",
  "/privacy-policy",
  "/terms-and-conditions",
  "/returns-and-refunds",
  "/shipping-policy",
  "/about",
  "/contact",
  "/faq",
  "/sitemap",
];

// PostgREST returns at most 1000 rows per request, so read page by page until a short page comes back.
async function rows(base, key, table, select, extra = "") {
  const out = [];
  for (let offset = 0; offset < 50000; offset += 1000) {
    const res = await fetch(`${base}/rest/v1/${table}?select=${select}${extra}&limit=1000&offset=${offset}`, {
      headers: sbHeaders(key),
    });
    if (!res.ok) throw new Error(`${table}: ${res.status}`);
    const page = await res.json();
    if (!Array.isArray(page)) throw new Error(`${table}: invalid response`);
    out.push(...page);
    if (page.length < 1000) return out;
  }
  throw new Error(`${table}: sitemap row limit reached`);
}

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export default async function handler(req, res) {
  const base = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY;

  const urls = STATIC_PATHS.map((p) => ({ loc: SITE + p, priority: p === "/" ? "1.0" : "0.3" }));
  try {
    if (!base || !key) throw new Error("Sitemap not configured");
    const [cats, designs, cols] = await Promise.all([
      rows(base, key, "categories", "slug", "&active=eq.true&order=slug"),
      // One address per design (all its colours are one page: /products/<slug>); only designs that have an active colour.
      rows(base, key, "products", "slug,updated_at,product_variants!inner(id)", "&active=eq.true&product_variants.active=eq.true&order=slug"),
      rows(base, key, "collections", "slug", "&active=eq.true&order=slug"),
    ]);
    for (const c of cols) urls.push({ loc: `${SITE}/collection/${c.slug}`, priority: "0.7" });
    for (const c of cats) {
      urls.push({ loc: `${SITE}/category/${c.slug}`, priority: "0.8" });
      urls.push({ loc: `${SITE}/category/${c.slug}/all`, priority: "0.7" });
    }
    for (const p of designs) {
      if (!p.slug) continue;
      urls.push({ loc: `${SITE}/products/${p.slug}`, priority: "0.8", lastmod: p.updated_at });
    }
    if (urls.length > 50000) throw new Error("Sitemap URL limit reached");
  } catch (e) {
    // Database trouble: a 200 with only the 8 static pages would be remembered (and shown to Google) as the real sitemap.
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Retry-After", "300");
    res.status(503).send("Sitemap temporarily unavailable");
    return;
  }

  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    urls
      .map(
        (u) =>
          `  <url><loc>${esc(u.loc)}</loc>${u.lastmod ? `<lastmod>${esc(String(u.lastmod).slice(0, 10))}</lastmod>` : ""}<priority>${u.priority}</priority></url>`
      )
      .join("\n") +
    `\n</urlset>\n`;

  res.setHeader("Content-Type", "application/xml; charset=utf-8");
  res.setHeader("Cache-Control", "s-maxage=3600, stale-while-revalidate=86400");
  res.status(200).send(xml);
}
