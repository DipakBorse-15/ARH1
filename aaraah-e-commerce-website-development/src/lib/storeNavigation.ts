import { jewelleryCategory } from "./jewellery";
import type { Category, Collection, ProductWithVariants } from "@/types";
import { categoryHref } from "./categoryLinks";
import { choices } from "./discovery";

export interface ShopLink {
  name: string;
  soon?: boolean;
  to: string;
  image?: string;
  slug?: string;
}
export interface MenuGroup {
  name: string;
  id: string;
  links: ShopLink[];
}
export interface StoreNavigation {
  menuCategories: ShopLink[];
  categories: ShopLink[];
  collections: ShopLink[];
  jewellery: ShopLink[];
  fabrics: ShopLink[];
  occasions: ShopLink[];
}

const priority = [
  "sarees",
  "saree",
  "blouses",
  "bottomwear",
  "dupattas-stoles",
  "kurties-kurta-sets",
  "lehengas",
  "jewellery",
  "jewelry",
];
const rank = (slug: string) => (priority.includes(slug) ? priority.indexOf(slug) : priority.length);
export const isJewellery = (slug = "") =>
  /^(?:jewell?ery(?:-sets?)?|earrings?|jhumkas?|necklaces?|necklace-sets?|bangles?|bracelets?|finger-rings?|rings?|anklets?|pendants?|mangalsutras?|maang-tikkas?)$/i.test(
    slug,
  );
const isRoot = (slug = "") => /^jewell?ery$/i.test(slug);

export function buildNavigation(
  categories: Category[],
  collections: Collection[],
  products: ProductWithVariants[],
): StoreNavigation {
  const active = new Map(categories.filter((c) => c.active).map((c) => [c.id, c]));
  const photos = new Map<string, string>();
  const types = new Set<string>();
  const stocked = new Set<string>();
  const ranges = new Map<string, Set<string>>();
  const fabrics: (string | null)[] = [],
    occasions: (string | null)[] = [];
  for (const p of products) {
    if (!p.active || !p.category_id || !active.has(p.category_id)) continue;
    const id = p.category_id;
    for (const v of p.variants) {
      if (!v.active || !v.is_available || !(v.stock_quantity > 0)) continue;
      stocked.add(id);
      const photo = v.images?.[0];
      if (photo?.url && !photos.has(id)) photos.set(id, photo.thumb_url || photo.url);
      const collection = v.collection_id ?? p.collection_id;
      if (collection) {
        const members = ranges.get(collection) ?? new Set<string>();
        members.add(id);
        ranges.set(collection, members);
      }
      if (jewelleryCategory(active.get(id))) {
        if (v.attributes?.jewellery_type) types.add(v.attributes.jewellery_type);
      } else if (!isJewellery(active.get(id)?.slug)) fabrics.push(v.fabric_type);
      occasions.push(v.best_for);
    }
  }
  const ordered = [...active.values()].sort(
    (a, b) =>
      rank(a.slug.replace(/-(&|and)-/g, "-")) - rank(b.slug.replace(/-(&|and)-/g, "-")) ||
      a.name.localeCompare(b.name, "en"),
  );
  const visible = ordered.filter((c) => stocked.has(c.id));
  const tiles = visible.map((c) => ({
    name: c.name,
    slug: c.slug,
    to: categoryHref(c.slug),
    image: c.image || photos.get(c.id),
  }));
  const live = collections.filter((c) => c.active && ranges.has(c.id));
  const root = visible.find(jewelleryCategory);
  const jewellery: ShopLink[] = tiles.filter((t) => isJewellery(t.slug) && !isRoot(t.slug));
  if (root) {
    for (const name of [...types].sort())
      jewellery.push({
        name,
        to: categoryHref(root.slug) + "/all?" + new URLSearchParams({ jewellery_type: name, stock: "1" }),
      });
    // Scope even shared collections (e.g. Festive) to jewellery, using the same URL as category pages.
    for (const c of live) {
      if (
        !ranges.get(c.id)?.has(root.id) ||
        jewellery.some((t) => t.slug === c.slug || t.name.toLowerCase() === c.name.toLowerCase())
      )
        continue;
      jewellery.push({
        name: c.name,
        to: "/collection/" + c.slug + "?" + new URLSearchParams({ category: root.slug }),
      });
    }
    jewellery.unshift({ name: "All jewellery", to: categoryHref(root.slug) + "/all" });
  }
  const links = (key: string, items: string[]) =>
    items.map((name) => ({ name, to: "/search?" + new URLSearchParams({ [key]: name, stock: "1" }) }));
  return {
    menuCategories: ordered.map((c) => ({
      name: c.name,
      slug: c.slug,
      image: c.image || photos.get(c.id),
      to: categoryHref(c.slug),
      soon: !stocked.has(c.id),
    })),
    categories: tiles,
    collections: live.map((c) => ({ name: c.name, slug: c.slug, to: "/collection/" + c.slug })),
    jewellery,
    fabrics: links("fabric", choices(fabrics)),
    occasions: links("occasion", choices(occasions)),
  };
}

export function menuGroups(nav: StoreNavigation): MenuGroup[] {
  return [
    { name: "Categories", id: "categories", links: nav.categories },
    { name: "Jewellery", id: "jewellery", links: nav.jewellery },
    { name: "Collections", id: "collections", links: nav.collections },
    { name: "Fabric", id: "fabric", links: nav.fabrics },
    { name: "Occasion", id: "occasion", links: nav.occasions },
  ].filter((group) => group.links.length);
}
