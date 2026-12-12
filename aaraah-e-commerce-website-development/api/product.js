// Serves a tiny HTML page with the right title, image and
// price for ONE product, only to link-preview bots (WhatsApp, Facebook, Telegram...).
// hostinger/server.js routes those bots here; normal visitors and Google get the regular site.
import { colorSlug, variantSeoDescription, variantSeoTitle } from "./_lib/seoText.js";
import { offerPolicy } from "./_lib/offerPolicy.js";
import { sbHeaders } from "./_lib/sbHeaders.js";

const SITE = "https://aaraah.in";

const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

function html(res, status, body, cache) {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", cache);
  res.status(status).send(body);
}

export default async function handler(req, res) {
  const slug = String((req.query && req.query.slug) || "").trim();
  const variantParam = req.query && req.query.variant ? String(req.query.variant) : "";
  const base = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY;

  const notFound = () =>
    html(
      res,
      404,
      `<!doctype html><html><head><meta charset="utf-8"><title>AARAAH</title><meta property="og:title" content="AARAAH"><meta property="og:site_name" content="AARAAH"></head><body>Product not found</body></html>`,
      "s-maxage=60"
    );

  const unavailable = () => {
    res.setHeader("Retry-After", "60");
    return html(res, 503, "<!doctype html><html><head><title>AARAAH</title></head><body>Product temporarily unavailable</body></html>", "no-store");
  };

  if (!slug) return notFound();
  if (!base || !key) return unavailable();

  let product;
  try {
    const select = "name,slug,brand,description,category:categories(name),variants:product_variants(sku,color,attributes,fabric_type,work_type,work_pattern,best_for,included_components,price,sale_price,stock_quantity,is_available,active,sort_order,images:product_images(url,sort_order))";
    const r = await fetch(
      `${base}/rest/v1/products?select=${encodeURIComponent(select)}&slug=eq.${encodeURIComponent(slug)}&active=eq.true&limit=1`,
      { headers: sbHeaders(key) }
    );
    if (!r.ok) return unavailable();
    const rows = await r.json();
    if (!Array.isArray(rows)) return unavailable();
    product = rows && rows[0];
    if (!product) {
      // Older web address of a product whose address was shortened -> permanent redirect to the new one.
      const o = await fetch(
        `${base}/rest/v1/products?select=slug&old_slugs=cs.${encodeURIComponent(`{${slug}}`)}&active=eq.true&limit=1`,
        { headers: sbHeaders(key) }
      );
      if (!o.ok) return unavailable();
      const found = await o.json();
      if (!Array.isArray(found)) return unavailable();
      if (found && found[0] && found[0].slug) {
        res.setHeader("Location", `/products/${encodeURIComponent(found[0].slug)}${variantParam ? `?variant=${encodeURIComponent(variantParam)}` : ""}`);
        res.setHeader("Cache-Control", "s-maxage=3600");
        return res.status(301).send("");
      }
    }
  } catch {
    return unavailable();
  }
  if (!product) return notFound();

  const variants = (product.variants || [])
    .filter((v) => v.active)
    .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
  const v = (variantParam && variants.find((x) => x.sku === variantParam) || variantParam && variants.find((x) => colorSlug(x.color) === colorSlug(variantParam))) || variants[0];
  const images = ((v && v.images) || []).slice().sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
  const image = images[0] && images[0].url;
  const price = v ? (v.sale_price != null && v.sale_price < v.price ? v.sale_price : v.price) : null;
  const inStock = !!v && v.is_available && v.stock_quantity > 0;

  // Same text the website itself shows (shared file api/_lib/seoText.js).
  const seoVariant = v || {};
  const core = variantSeoTitle(product, seoVariant);
  const title = /aaraah/i.test(core) ? core : `${core} | AARAAH`;
  const description = variantSeoDescription(product, seoVariant);
  const url = `${SITE}/products/${encodeURIComponent(product.slug)}${v && v.sku ? `?variant=${encodeURIComponent(v.sku)}` : ""}`;

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.name,
    description,
    brand: { "@type": "Brand", name: product.brand || "AARAAH" },
    ...(image ? { image } : {}),
    url,
    ...(price != null
      ? {
          offers: {
            "@type": "Offer",
            ...offerPolicy,
            url,
            priceCurrency: "INR",
            price: String(price),
            availability: inStock ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
          },
        }
      : {}),
  };

  const meta = [
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(description)}">`,
    `<link rel="canonical" href="${esc(`${SITE}/products/${encodeURIComponent(product.slug)}`)}">`,
    `<meta property="og:site_name" content="AARAAH">`,
    `<meta property="og:type" content="product">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(description)}">`,
    `<meta property="og:url" content="${esc(url)}">`,
    image ? `<meta property="og:image" content="${esc(image)}">` : "",
    price != null ? `<meta property="product:price:amount" content="${esc(price)}">` : "",
    price != null ? `<meta property="product:price:currency" content="INR">` : "",
    `<meta name="twitter:card" content="${image ? "summary_large_image" : "summary"}">`,
    `<meta name="twitter:title" content="${esc(title)}">`,
    `<meta name="twitter:description" content="${esc(description)}">`,
    image ? `<meta name="twitter:image" content="${esc(image)}">` : "",
    `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, "\\u003c")}</script>`,
  ]
    .filter(Boolean)
    .join("\n");

  html(
    res,
    200,
    `<!doctype html><html lang="en"><head><meta charset="utf-8">\n${meta}\n</head><body><h1>${esc(product.name)}</h1>${price != null ? `<p>Rs. ${esc(price)}</p>` : ""}<p><a href="${esc(url)}">View on AARAAH</a></p></body></html>`,
    "s-maxage=300, stale-while-revalidate=3600"
  );
}
