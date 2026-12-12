import {facets,specLabels,type Facet} from "@/lib/jewellery";
import type { ProductFilters } from "@/services/products";

const PRICE_RANGES: { label: string; min?: number; max?: number }[] = [
  { label: "All prices" },
  { label: "Under ₹1,000", max: 999.99 },
  { label: "Under ₹3,000", max: 2999.99 },
  { label: "₹1,000 to under ₹3,000", min: 1000, max: 2999.99 },
  { label: "₹3,000 to under ₹5,000", min: 3000, max: 4999.99 },
  { label: "₹5,000 and above", min: 5000 },
];

export function FilterPanel({
  filters,
  availableColors,
  availableSizes = [],
  jewellery={}, fabrics = [], occasions = [],
  onChange,
}: {
  filters: ProductFilters;
  availableColors: string[];
  /** Size section only renders when the products on this page actually have sizes. */
  availableSizes?: string[];
  jewellery?:Partial<Record<Facet,string[]>>;
  fabrics?: string[];
  occasions?: string[];
  onChange: (next: ProductFilters) => void;
}) {
  return (
    <div className="space-y-6">
      {([...facets,"fabric", "occasion"] as const).map(key => {
        const items = key === "fabric" ? fabrics : key==="occasion"?occasions:jewellery[key]||[];
        const title = key === "fabric" ? "Fabric" : key==="occasion"?"Occasion":specLabels[key];
        const selected = filters[key];
        if (!items.length && !selected) return null;
        return <label key={key} className="block text-sm font-semibold">
          {title}
          <select className="mt-2 block w-full rounded-md border bg-white p-2 font-normal"
            value={selected || ""} onChange={e => onChange({...filters, [key]: e.target.value || undefined, page: 1})}>
            <option value="">{key==="fabric"?"All fabrics":key==="occasion"?"All occasions":"All"}</option>
            {selected && !items.includes(selected) && <option>{selected}</option>}
            {items.map(item => <option key={item}>{item}</option>)}
          </select>
        </label>;
      })}
      <div>
        <h2 className="mb-2 text-sm font-semibold text-stone-900">Price</h2>
        <div className="space-y-1.5">
          {PRICE_RANGES.map((r) => {
            const isActive = filters.minPrice === r.min && filters.maxPrice === r.max;
            return (
              <button
                key={r.label}
                aria-pressed={isActive}
                onClick={() => onChange({ ...filters, minPrice: r.min, maxPrice: r.max, page: 1 })}
                className={`block w-full rounded-md px-2 py-1.5 text-left text-sm transition ${
                  isActive ? "bg-rose-900 text-white" : "text-stone-600 hover:bg-stone-100"
                }`}
              >
                {r.label}
              </button>
            );
          })}
        </div>
      </div>

      {availableColors.length > 0 && (
        <div>
          <h2 className="mb-2 text-sm font-semibold text-stone-900">Colour</h2>
          <div className="flex flex-wrap gap-2">
            <button
              aria-pressed={!filters.color}
              onClick={() => onChange({ ...filters, color: undefined, page: 1 })}
              className={`rounded-full border px-3 py-1 text-xs ${
                !filters.color ? "border-rose-900 bg-rose-900 text-white" : "border-stone-300 text-stone-600"
              }`}
            >
              All
            </button>
            {availableColors.map((c) => (
              <button
                key={c}
                aria-pressed={filters.color === c}
                onClick={() => onChange({ ...filters, color: c, page: 1 })}
                className={`rounded-full border px-3 py-1 text-xs ${
                  filters.color === c ? "border-rose-900 bg-rose-900 text-white" : "border-stone-300 text-stone-600"
                }`}
              >
                {c}
              </button>
            ))}
          </div>
        </div>
      )}

      {availableSizes.length > 0 && (
        <div>
          <h2 className="mb-2 text-sm font-semibold text-stone-900">Size</h2>
          <div className="flex flex-wrap gap-2">
            <button
              aria-pressed={!filters.size}
              onClick={() => onChange({ ...filters, size: undefined, page: 1 })}
              className={`rounded-full border px-3 py-1 text-xs ${
                !filters.size ? "border-rose-900 bg-rose-900 text-white" : "border-stone-300 text-stone-600"
              }`}
            >
              All
            </button>
            {availableSizes.map((sz) => (
              <button
                key={sz}
                aria-pressed={filters.size === sz}
                onClick={() => onChange({ ...filters, size: sz, page: 1 })}
                className={`rounded-full border px-3 py-1 text-xs ${
                  filters.size === sz ? "border-rose-900 bg-rose-900 text-white" : "border-stone-300 text-stone-600"
                }`}
              >
                {sz}
              </button>
            ))}
          </div>
        </div>
      )}

      <label className="flex items-center gap-2 text-sm text-stone-700">
        <input
          type="checkbox"
          checked={!!filters.inStockOnly}
          onChange={(e) => onChange({ ...filters, inStockOnly: e.target.checked, page: 1 })}
          className="h-4 w-4 rounded border-stone-300 text-rose-900 focus:ring-rose-900"
        />
        In stock only
      </label>
    </div>
  );
}

export function SortDropdown({ value, onChange }: { value: ProductFilters["sort"]; onChange: (v: ProductFilters["sort"]) => void }) {
  return (
    <select
      aria-label="Sort products"
      value={value || "newest"}
      onChange={(e) => onChange(e.target.value as ProductFilters["sort"])}
      className="rounded-full border border-stone-300 bg-white px-3 py-2 text-sm text-stone-700 focus:border-rose-900 focus:outline-none"
    >
      <option value="newest">Newest</option>
      <option value="price-asc">Price: Low to High</option>
      <option value="price-desc">Price: High to Low</option>
      <option value="rating">Top Rated</option>
    </select>
  );
}
