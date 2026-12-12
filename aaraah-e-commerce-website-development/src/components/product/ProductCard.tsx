import { thumbUrl } from "@/lib/thumb";
import { WishlistButton } from "@/components/product/WishlistButton";
import { useState } from "react";
import { Link } from "react-router-dom";
import { PriceDisplay } from "./PriceDisplay";
import type { ProductVariant, ProductWithVariants } from "@/types";
import { mainColorKey, mainColorLabel } from "@/lib/mainColor";
import { ratingFor, useRatingSummary } from "@/services/ratings";

/**
 * Renders one colour as its own tile. `variant` selects which colour of the
 * (possibly multi-colour) product this card represents — pass it explicitly
 * when flattening a product's variants into individual grid cards.
 */
export function ProductCard({ product, variant, eager = false, responsive = false }: { responsive?: boolean; product: ProductWithVariants; variant?: ProductVariant; eager?: boolean }) {
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  // 2nd photo is fetched only once the mouse first touches the card (no extra image traffic otherwise; phones never load it).
  const [hovered, setHovered] = useState(false);
  const [loaded2Src, setLoaded2Src] = useState<string | null>(null);
  const summary = useRatingSummary();
  const activeVariants = product.variants.filter((v) => v.active);
  const shown = variant ?? activeVariants[0];
  if (!shown) return null;

  const image = shown.images?.[0];
  const image2 = shown.images?.[1];
  const src = thumbUrl(image, 400);
  const src2 = thumbUrl(image2, 400);
  const loaded = !!src && loadedSrc === src;
  const failed = !!src && failedSrc === src;
  const inStock = shown.is_available && shown.stock_quantity > 0;
  // The card shows the MAIN colour only; variation colours (maroon, wine ...) appear on the product page.
  const shownKey = mainColorKey(shown);
  const mainLabel = mainColorLabel(shown);
  const otherColourCount = new Set(activeVariants.map(mainColorKey)).size - 1;
  const rating = ratingFor(
    summary,
    product.id,
    activeVariants.filter((v) => mainColorKey(v) === shownKey).map((v) => v.id)
  );

  return (
    <div className="relative group" onMouseEnter={() => setHovered(true)}>
    <Link
      to={`/products/${product.slug}?variant=${encodeURIComponent(shown.sku)}`}
      state={{ fromProductCard: true }}
      className="block overflow-hidden rounded-2xl border border-stone-200 bg-white transition-all duration-300 hover:border-rose-900"
    >
      <div className="relative aspect-[3/4] overflow-hidden bg-stone-100">
        {image && src && !failed ? (
          <>
            {!eager && !loaded && <div className="absolute inset-0 animate-shimmer" />}
            <img
              key={src}
              src={src}
              srcSet={responsive && src.endsWith("?w=400") ? src.slice(0, -3) + "320 320w, " + src + " 400w" : undefined}
              sizes={responsive ? "(max-width: 639px) calc(50vw - 24px), 400px" : undefined}
              alt={image.alt_text || product.name}
              loading={eager ? "eager" : "lazy"}
              fetchPriority={eager ? "high" : undefined}
              decoding="async"
              width={480}
              height={640}
              onLoad={() => setLoadedSrc(src)}
              onError={() => setFailedSrc(src)}
              className={`h-full w-full object-cover object-top transition-opacity duration-500 ${
                eager || loaded ? "opacity-100" : "opacity-0"
              }`}
            />
            {hovered && image2 && src2 && (
              <img
                key={src2}
                src={src2}
                width={480} height={640}
                alt=""
                aria-hidden="true"
                decoding="async"
                onLoad={() => setLoaded2Src(src2)}
                onError={() => setLoaded2Src(null)}
                className={`absolute inset-0 h-full w-full object-cover object-top transition-opacity duration-300 ${
                  loaded2Src === src2 ? "opacity-0 group-hover:opacity-100" : "opacity-0"
                }`}
              />
            )}
          </>
        ) : (
          <div className="flex h-full w-full items-center justify-center text-stone-500">{failed ? "Image unavailable" : "No Image"}</div>
        )}
        {!inStock && (
          <span className="absolute left-2 top-2 rounded-full bg-stone-900/90 px-2.5 py-1 text-[11px] font-medium text-white">
            Out of stock
          </span>
        )}
        {product.collection?.name && (
          <span className="absolute right-2 top-2 rounded-full bg-white/90 px-2.5 py-1 text-[11px] font-medium text-rose-900">
            {product.collection.name}
          </span>
        )}
      </div>
      <div className="space-y-0.5 p-3 leading-tight">
        <h3 className="truncate text-sm font-medium leading-snug text-stone-800" title={product.name}>
          {product.name}
        </h3>
        {(mainLabel || otherColourCount > 0 || rating !== null) && (
          <p className="flex items-center justify-between gap-2 text-xs text-stone-500">
            <span className="min-w-0 truncate">
              {mainLabel}{shown.color && shown.color.trim().toLowerCase() !== mainLabel.toLowerCase() ? ` · ${shown.color}` : ""}
              {otherColourCount > 0 && (
                <span className="text-stone-500">
                  {mainLabel ? " " : ""}(+{otherColourCount} Color{otherColourCount > 1 ? "s" : ""})
                </span>
              )}
            </span>
            {rating !== null && (
              <span className="inline-flex shrink-0 items-center gap-0.5 font-medium text-stone-700" title={`${rating.toFixed(1)} out of 5`}>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="#d97706" aria-hidden="true">
                  <path d="M12 2l3.09 6.26L22 9.27l-5 4.87L18.18 21 12 17.77 5.82 21 7 14.14 2 9.27l6.91-1.01L12 2z" />
                </svg>
                {rating.toFixed(1)}
              </span>
            )}
          </p>
        )}
        <div className="pt-0.5 text-sm">
          <PriceDisplay variant={shown} size="sm" />
        </div>
      </div>
    </Link>
    <div className="pointer-events-none absolute inset-x-px top-px aspect-[3/4]">
      <WishlistButton variantId={shown.id} className="pointer-events-auto absolute bottom-2 right-2" />
    </div>
    </div>
  );
}
