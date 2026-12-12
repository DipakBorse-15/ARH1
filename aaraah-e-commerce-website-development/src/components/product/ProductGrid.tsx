import { ProductCard } from "./ProductCard";
import { EmptyState } from "@/components/ui/States";
import type { ProductVariant, ProductWithVariants } from "@/types";

export function ProductGrid({
  products,
  items,
  emptyMessage,
  byVariant = false,
  columnsClass = "grid-cols-2 md:grid-cols-3 lg:grid-cols-4",
  eagerCount = 0,
  responsiveCards = false,
}: {
  products?: ProductWithVariants[];
  /** Pre-flattened (product, variant) pairs — e.g. cross-product recommendations. Takes priority over `products`. */
  items?: { product: ProductWithVariants; variant: ProductVariant }[];
  emptyMessage?: string;
  /** When true, every active colour of `products` gets its own tile instead of one tile per product. */
  byVariant?: boolean;
  /** Tailwind grid-cols classes; the homepage passes a strict 4-per-row layout. */
  columnsClass?: string;
  /** The first few photos (the ones visible without scrolling) load at once instead of lazily. */
  eagerCount?: number;
  responsiveCards?: boolean;
}) {
  const cards = items
    ? items.map((it) => ({ key: it.variant.id, product: it.product, variant: it.variant }))
    : byVariant
      ? (products || []).flatMap((p) => p.variants.filter((v) => v.active).map((v) => ({ key: v.id, product: p, variant: v })))
      : (products || []).map((p) => ({ key: p.id, product: p, variant: undefined }));

  if (!cards.length) {
    return <EmptyState title="No products found" message={emptyMessage || "Try adjusting your filters or check back soon."} />;
  }

  return (
    <div className={`grid gap-3 sm:gap-4 ${columnsClass}`}>
      {cards.map((c, i) => (
        // Capped stagger: a long grid still settles in quickly instead of a
        // slow cascading tail down the page.
        <div key={c.key} className={i < eagerCount ? "" : "animate-fade-rise-in"} style={{ animationDelay: `${Math.min(i, 7) * 100}ms` }}>
          <ProductCard responsive={responsiveCards} product={c.product} variant={c.variant} eager={i < eagerCount} />
        </div>
      ))}
    </div>
  );
}
