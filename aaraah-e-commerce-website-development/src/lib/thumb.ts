import type { ProductImage } from "@/types";
import { displayPhoto, imgSrc } from "@/lib/imgProxy";

/** Small photo for cards, swatches, cart and wishlist. Falls back to the full photo when no thumbnail exists yet. */
export function thumbUrl(img?: Pick<ProductImage, "url" | "thumb_url"> | null, width?: 144 | 400): string | undefined {
  if (!img) return undefined;
  const src = img.thumb_url || img.url;
  return width && src ? displayPhoto(src, width) : imgSrc(src);
}

export const THUMB_SIDE = 640;
export const THUMB_QUALITY = 0.8;
