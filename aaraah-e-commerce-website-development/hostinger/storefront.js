// Never infer the public hostname from an arbitrary client-supplied forwarded
// header. If the proxy rewrites Host, leave the browser fallback in control.
export function apexLocation(req) {
  if (req.method !== "GET" && req.method !== "HEAD") return null;
  const www = /^www\.aaraah\.in\.?(?::(?:443|80))?$/i;
  if (!www.test(req.headers.host || "")) return null;
  const forwarded = req.headers["x-forwarded-host"];
  if (forwarded && !www.test(String(forwarded).split(",")[0].trim())) return null;
  const path = req.url;
  if (!path?.startsWith("/") || /[\x00-\x20\x7f-\uffff\\]/.test(path)) return null;
  return "https://aaraah.in" + path;
}

// Fixed sizes bound the number of cached copies. Coalesce requests for
// the same photo. Never queue an unlimited amount of image work on Node.
const jobs = new Map();
const waiting = [];
let active = 0;
let engine;
export async function sizedPhoto(source, width, key, save) {
  if (![144, 320, 400, 720, 800].includes(width) || !/^image\/(jpeg|png|webp)$/.test(source.type)) return source;
  if (jobs.has(key)) return jobs.get(key);
  if (jobs.size >= 15) return source;
  const job = (async () => {
    if (active >= 3) await new Promise(resolve => waiting.push(resolve));
    else active++;
    try {
      engine ??= import("sharp").then(({default: sharp}) => sharp).catch(() => null);
      const sharp = await engine;
      if (!sharp) return source;
      const image = sharp(source.buf || source.body, { limitInputPixels: 16000000 });
      const meta = await image.metadata();
      if (!["jpeg","png","webp"].includes(meta.format) || meta.pages > 1 || meta.width <= width) return source;
      const bytes = await image.rotate().resize({ width, withoutEnlargement: true })
        .webp({ quality: width === 320 ? 77 : width === 720 ? 81 : width === 144 ? 78 : 85, effort: 2 }).toBuffer();
      return bytes.length < source.size ? save(key, "image/webp", bytes) : source;
    } catch {
      return source;
    }
  })().finally(() => {
    jobs.delete(key);
    if (waiting.length) waiting.shift()();
    else active--;
  });
  jobs.set(key, job);
  return job;
}

// Mirror the listing's newest-first order and one representative per main colour.
// The feed already has its images in display order. Never mutate that shared cache.
export function categoryCovers(products, categoryId, prefix) {
  if (!categoryId || !prefix) return [];
  const time = v => Date.parse(v.created_at) || 0;
  const unavailable = v => Number(!(v.is_available && v.stock_quantity > 0));
  const covers = products.filter(p => p.active && p.category_id === categoryId)
    .sort((a, b) => time(b) - time(a))
    .flatMap(p => {
      const groups = new Map();
      const variants = (p.variants || []).filter(v => v.active)
        .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
      for (const v of variants) {
        const key = (v.color_group?.trim() || v.color?.trim() || v.id).toLowerCase().replace(/\s+/g, " ");
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(v);
      }
      return Array.from(groups.values(), group => group.sort((a, b) =>
        unavailable(a) - unavailable(b) || Number(!a.images?.length) - Number(!b.images?.length) ||
        (a.sort_order ?? 0) - (b.sort_order ?? 0) || time(a) - time(b))[0]);
    })
    .sort((a, b) => time(b) - time(a)).slice(0, 2);
  const urls = covers.map(v => v.images?.[0]?.thumb_url || v.images?.[0]?.url);
  if (!urls.every(u => u?.startsWith(prefix + "product-images/") && !/[?#]/.test(u))) return [];
  return urls.map(u => "/img/" + u.slice(prefix.length));
}
