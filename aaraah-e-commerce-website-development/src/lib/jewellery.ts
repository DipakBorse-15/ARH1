export const jewelleryCategory = (category?: { slug?: string; name?: string } | null) =>
  [category?.slug, category?.name].some((value) => /^jewell?ery$/i.test(value?.trim() || ""));
export const types = [
  "Earrings",
  "Necklaces",
  "Jewellery Sets",
  "Bangles",
  "Bracelets",
  "Rings",
  "Anklets",
  "Pendants",
  "Mangalsutra",
  "Maang Tikka",
  "Nose Pins",
  "Hair Accessories",
  "Other",
];
export const facets = ["jewellery_type", "base_metal", "plating", "stone", "jewellery_style"] as const;
export type Facet = (typeof facets)[number];
export type Specs = Record<string, string | undefined>;
export const specLabels = {
  jewellery_type: "Jewellery type",
  base_metal: "Base metal",
  plating: "Plating / polish",
  stone: "Stone",
  jewellery_style: "Jewellery style",
  weight_g: "Weight (g)",
  length_cm: "Length (cm)",
  adjustable: "Adjustable",
  closure: "Closure",
  care: "Care instructions",
  warranty: "Warranty",
};
export const specKeys = Object.keys(specLabels) as Array<keyof typeof specLabels>;
export function specError(values: Specs) {
  if (!types.includes(values.jewellery_type || "")) return "Select a valid jewellery type.";
  for (const key of ["length_cm", "weight_g"] as const) {
    const value = values[key];
    if (value && (!Number.isFinite(Number(value)) || Number(value) <= 0)) return specLabels[key] + " must be positive.";
  }
  if (values.adjustable && !["Yes", "No"].includes(values.adjustable)) return "Adjustable must be Yes or No.";
  return "";
}
