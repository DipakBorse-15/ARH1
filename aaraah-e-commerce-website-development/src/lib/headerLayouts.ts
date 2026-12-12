export const headerLayouts = [
  {
    id: "two-row",
    label: "01 · Two rows",
    desktop: "Wide search above the category menu.",
    mobile: "Search bar and a scrollable category row below the logo.",
  },
  {
    id: "centered",
    label: "02 · Centred logo",
    desktop: "Centred logo with search on the left and a short category menu below.",
    mobile: "Centred logo with tap-to-open search and category shortcuts.",
  },
  {
    id: "search-first",
    label: "05 · Search first",
    desktop: "Ethnic Wear and Jewellery next to a large search bar.",
    mobile: "Ethnic Wear and Jewellery shortcuts beside a full-width search row.",
  },
] as const;

export type HeaderLayout = (typeof headerLayouts)[number]["id"];

export function resolveHeaderLayout(value?: string | null): HeaderLayout {
  return headerLayouts.find(({ id }) => id === value)?.id ?? "two-row";
}
