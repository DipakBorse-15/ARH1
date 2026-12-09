import { siteConfig } from "@/config/site";
import type { ProductVariant } from "@/types";

export function formatINR(amount: number): string {
  return `${siteConfig.currencySymbol}${Number(amount).toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

export function PriceDisplay({ variant, size = "md" }: { variant: ProductVariant; size?: "sm" | "md" | "lg" }) {
  const hasSale = Number.isFinite(variant.price) && variant.price > 0 &&
    variant.sale_price != null && Number.isFinite(variant.sale_price) &&
    variant.sale_price >= 0 && variant.sale_price < variant.price;
  const sellingPrice = hasSale ? (variant.sale_price as number) : variant.price;

  const savedAmount = variant.price - sellingPrice;
  const discountPercent = hasSale ? Math.round(100 * savedAmount / variant.price) : 0;

  const priceClass = size === "lg" ? "text-2xl md:text-3xl" : size === "sm" ? "text-sm" : "text-lg";
  const mrpClass = size === "lg" ? "text-base" : "text-xs";

  return (
    <div>
      <div className="flex flex-wrap items-baseline gap-2">
        <span className={`font-semibold text-stone-900 ${priceClass}`}>{formatINR(sellingPrice)}</span>
        {hasSale && (
          <>
            <span className={`text-stone-500 line-through ${mrpClass}`}>{formatINR(variant.price)}</span>
            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">
              {discountPercent}% off
            </span>
          </>
        )}
      </div>
      {/* "You save" is left out of the small listing cards (size="sm"); the product page still shows it. */}
      {size !== "sm" && hasSale && savedAmount > 0 && (
        <p className="mt-0.5 text-xs text-emerald-700">You save {formatINR(savedAmount)}</p>
      )}
    </div>
  );
}
