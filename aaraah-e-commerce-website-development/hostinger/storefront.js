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
  if (![144, 400, 800].includes(width) || !/^image\/(jpeg|png|webp)$/.test(source.type)) return source;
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
        .webp({ quality: width === 144 ? 78 : 85, effort: 2 }).toBuffer();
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
