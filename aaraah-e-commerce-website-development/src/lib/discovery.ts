import {facets} from "./jewellery";
import type { ProductFilters } from "@/services/products";
import type { ProductVariant, ProductWithVariants } from "@/types";

const aliases = new Map<string, string>();
for (const family of [
  ["saree", "sari", "saris", "sarees", "saari", "sare", "साड़ी", "साडी"],
  ["kurti", "kurtee", "kurtis", "kurties", "कुर्ती"],
  ["lehenga", "lehnga", "lehengas", "lahenga", "लहंगा"],
  ["jewellery", "jewelry", "jwellery"], ["dupatta", "dupattas", "duppatta"],
  ["earring", "earrings"], ["blouse", "blouses"], ["grey", "gray"],
]) for (const word of family) aliases.set(word.normalize("NFC"), family[0]);

export function words(value: string) {
  return (value.toLowerCase().normalize("NFC").match(/[\p{L}\p{N}\p{M}]+/gu) ?? [])
    .map(word => aliases.get(word) ?? word);
}

export function matchesWords(tokens: string[], value: string) {
  const fields = words(value);
  return tokens.length > 0 && tokens.every(token =>
    fields.some(field => field === token || (token.length >= 3 && field.startsWith(token))));
}

export function matchesVariant(tokens: string[], p: ProductWithVariants, v: ProductVariant) {
  return matchesWords(tokens, [p.name, p.brand, p.parent_sku, p.collection?.name,
    v.sku, v.color, v.color_group, v.fabric_type, v.best_for, ...facets.map(key=>v.attributes?.[key]), v.attributes?.jewellery_type?"jewellery":""].join(" "));
}

export function values(raw?: string | null) {
  return (raw || "").split(/[,;|\n]+/).map(s => s.trim().replace(/\s+/g, " "))
    .filter(s => s && !/^(?:-|n\/?a|none|null|not applicable)$/i.test(s));
}

export function choices(raw: (string | null | undefined)[]) {
  return [...new Map(raw.flatMap(values).map(v => [v.toLowerCase(), v])).values()]
    .sort((a,b) => a.localeCompare(b));
}

export function hasValue(raw: string | null, selected?: string) {
  return !selected || values(raw).some(v => v.toLowerCase() === selected.toLowerCase());
}

const sorts = ["newest", "price-asc", "price-desc", "rating"] as const;
const fields = [...facets,"color","size","fabric","occasion","minPrice","maxPrice","sort","page"] as const;

export function readFilters(params: URLSearchParams): ProductFilters {
  const price = (key: string) => {
    const raw = params.get(key) || "";
    return /^\d{1,10}(\.\d{1,2})?$/.test(raw) ? Number(raw) : undefined;
  };
  const page = Number(params.get("page"));
  return {
    ...Object.fromEntries(facets.filter(k=>params.get(k)).map(k=>[k,params.get(k)])),
    sort: sorts.find(v => v === params.get("sort")) ?? "newest",
    page: Number.isSafeInteger(page) && page > 0 ? page : 1,
    color: params.get("color") || undefined, size: params.get("size") || undefined,
    fabric: params.get("fabric") || undefined, occasion: params.get("occasion") || undefined,
    minPrice: price("minPrice"), maxPrice: price("maxPrice"), inStockOnly: params.get("stock") === "1",
  };
}

export function filterParams(current: URLSearchParams, next: ProductFilters) {
  const params = new URLSearchParams(current);
  for (const key of fields) {
    const value = next[key];
    if (value == null || value === "" || (key === "page" && value === 1) || (key === "sort" && value === "newest")) params.delete(key);
    else params.set(key, String(value));
  }
  if (next.inStockOnly) params.set("stock", "1");
  else params.delete("stock");
  return params;
}

export function pageLinks(total: number, current: number) {
  return [...new Set([1, current-2, current-1, current, current+1, current+2, total])]
    .filter(page => page > 0 && page <= total);
}
