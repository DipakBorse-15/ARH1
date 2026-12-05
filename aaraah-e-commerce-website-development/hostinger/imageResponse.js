// A bounded read protects memory even if an upstream omits Content-Length.
export async function readImageBody(response, limit) {
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > limit || !response.body) {
    await response.body?.cancel().catch(() => {});
    throw new Error("Image exceeds size limit or has no body");
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > limit) throw new Error("Image exceeds size limit");
      chunks.push(Buffer.from(part.value));
    }
    if (!size) throw new Error("Empty image");
    return Buffer.concat(chunks, size);
  } catch (err) {
    await reader.cancel().catch(() => {});
    throw err;
  } finally {
    reader.releaseLock();
  }
}
export function imageUnavailable(res, status) {
  res.writeHead(status, {
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-store",
    "Retry-After": "30",
    "X-Content-Type-Options": "nosniff",
  });
  res.end("Image temporarily unavailable");
}
