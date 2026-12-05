/** Excel display text -> number. Empty cells are null; malformed cells are NaN, never zero. */
export function importNumber(value: string | undefined, kind: "money" | "stock" | "percent" = "money"): number | null {
  let text = String(value ?? "").trim();
  if (!text) return null;
  const percentSuffix = kind === "percent" && text.endsWith("%");
  if (percentSuffix) text = text.slice(0, -1).trim();
  if (kind === "money") text = text.replace(/^(?:₹|INR\s*|Rs\.?\s*)/i, "").trim();
  if (!/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d+)?$/.test(text)) return NaN;
  let number = Number(text.replace(/,/g, ""));
  if (!Number.isFinite(number)) return NaN;
  if (kind === "percent" && (percentSuffix || number > 1)) number /= 100;
  return number;
}

function validMoney(value: number): boolean {
  return Number.isFinite(value) && value >= 0 && value <= 99_999_999.99 && Math.abs(value * 100 - Math.round(value * 100)) < 0.0001;
}

export function importVariantProblem(v: {
  price: number; salePrice: number | null; stock: number | null; colorGroup: string;
  discountPercent: number | null; discountAmount: number | null;
}): string | null {
  if (!validMoney(v.price) || v.price <= 0) return "MRP sahi aur 0 se zyada hona chahiye (max 2 decimals)";
  if (v.salePrice !== null && (!validMoney(v.salePrice) || v.salePrice <= 0 || v.salePrice > v.price)) return "Selling Price 0 se zyada aur MRP se kam ya barabar hona chahiye";
  if (v.stock !== null && (!Number.isSafeInteger(v.stock) || v.stock < 0 || v.stock > 999999)) return "Stock 0 ya zyada ka poora number hona chahiye";
  if (v.discountPercent !== null && (!Number.isFinite(v.discountPercent) || v.discountPercent < 0 || v.discountPercent > 1)) return "Discount % invalid hai";
  if (v.discountAmount !== null && (!validMoney(v.discountAmount) || v.discountAmount > v.price)) return "Discount Amount invalid hai";
  if (!v.colorGroup) return "Main Color khali hai";
  return null;
}
