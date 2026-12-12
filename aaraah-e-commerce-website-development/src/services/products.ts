import { facets, type Facet } from "@/lib/jewellery";
import { choices, hasValue, matchesVariant, words } from "@/lib/discovery";
import { supabase } from "@/lib/supabase";
import { resizeImage } from "@/lib/imageResize";
import { THUMB_SIDE, THUMB_QUALITY } from "@/lib/thumb";
import { shortSlug } from "@/lib/slugs";
import { mainColorKey, mainColorLabel } from "@/lib/mainColor";
import { loadRatingSummary, ratingFor } from "@/services/ratings";
import type { Collection, Product, ProductVariant, ProductWithVariants } from "@/types";

const PRODUCT_SELECT = `
  *,
  category:categories(*),
  collection:collections(*),
  variants:product_variants(
    *,
    images:product_images(*),
    collection:collections(*)
  )
`;

// Lean select for the many small product cards (home page, "similar" strip): only what a card shows.
// No descriptions, bullet points, SEO text, or any other long text. KEEP IN SYNC with FEED_SELECT in hostinger/server.js.
const CARD_LITE_SELECT =
  "id,brand,parent_sku,name,slug,category_id,collection_id,active,created_at," +
  "collection:collections(id,name,slug)," +
  "variants:product_variants(id,product_id,sku,color,color_group,color_hex,price,sale_price,discount_percent,discount_amount,stock_quantity,is_available,active,collection_id,sort_order,created_at,attributes,fabric_type,best_for," +
  "images:product_images(id,variant_id,url,thumb_url,alt_text,sort_order))";

// The card list is remembered for 2 minutes inside the open page, so moving between Home, categories and
// product pages does not download it again. On Hostinger (VITE_IMG_PROXY=1) it comes from our own server,
// which asks Supabase at most once every 2 minutes for ALL visitors together; if that server answer is
// missing for any reason, the browser asks Supabase directly (exactly like before).
const FEED_TTL_MS = 2 * 60_000;
let feedCache: { at: number; data: ProductWithVariants[] } | null = null;
let feedInflight: Promise<ProductWithVariants[]> | null = null;

async function fetchFeedFromOwnServer(): Promise<ProductWithVariants[] | null> {
  if (import.meta.env.VITE_IMG_PROXY !== "1") return null;
  try {
    // index.html may already have started this download (Home / category pages); use it once, then ask normally.
    const w = window as unknown as { __aaraahFeed?: Promise<Response> };
    const early = w.__aaraahFeed;
    w.__aaraahFeed = undefined;
    let res: Response | null = null;
    if (early) {
      try {
        res = await early;
      } catch {
        res = null;
      }
    }
    if (!res || !res.ok) res = await fetch("/data/products-feed", { headers: { Accept: "application/json" } });
    if (!res.ok) return null;
    const json = await res.json();
    return Array.isArray(json) ? (json as ProductWithVariants[]) : null;
  } catch {
    return null;
  }
}

/** Stable unique-key pagination, including servers with a smaller row cap. */
async function readPages<T extends { id: string }>(fetchPage: (after: string | null) => PromiseLike<{ data: unknown[] | null; error: unknown }>): Promise<T[]> {
  const rows: T[] = [];
  let after: string | null = null;
  while (true) {
    const { data, error } = await fetchPage(after);
    if (error) throw error;
    if (!data?.length) return rows;
    const page = data as T[];
    const next = page[page.length - 1].id;
    if (!next || next === after) throw new Error("Could not paginate products.");
    rows.push(...page);
    after = next;
  }
}

export async function loadCardFeed(): Promise<ProductWithVariants[]> {
  if (feedCache && Date.now() - feedCache.at < FEED_TTL_MS) return feedCache.data;
  if (!feedInflight) {
    feedInflight = (async () => {
      let data = await fetchFeedFromOwnServer();
      if (!data) {
        data = await readPages<ProductWithVariants>((after) => {
          let query = supabase.from("products").select(CARD_LITE_SELECT).eq("active", true).order("id").limit(500);
          if (after) query = query.gt("id", after);
          return query;
        });
      }
      data = data.map(sortVariantImages);
      feedCache = { at: Date.now(), data };
      return data;
    })().finally(() => {
      feedInflight = null;
    });
  }
  return feedInflight;
}

function sortVariantImages(product: ProductWithVariants): ProductWithVariants {
  return {
    ...product,
    variants: (product.variants || [])
      .slice()
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((v) => ({ ...v, images: (v.images || []).slice().sort((a, b) => a.sort_order - b.sort_order) })),
  };
}

export interface ProductFilters extends Partial<Record<Facet,string>> {
  categorySlug?: string;
  collectionSlug?: string;
  search?: string;
  fabric?: string;
  occasion?: string;
  color?: string;
  size?: string;
  minPrice?: number;
  maxPrice?: number;
  inStockOnly?: boolean;
  sort?: "newest" | "price-asc" | "price-desc" | "rating" | "relevance";
  page?: number;
  pageSize?: number;
}

/** One tile on a listing page = one colour (variant) of a design (product). */
export interface ListingCard {
  product: ProductWithVariants;
  variant: ProductVariant;
}

export interface ProductFilterResult {
  /** The cards of the asked page (one per colour). */
  cards: ListingCard[];
  /** How many colour cards match all filters (all pages). */
  total: number;
  /** Colour / size choices of the WHOLE category or collection (not narrowed by the colour/size/price/stock filters). */
  colors: string[];
  sizes: string[];
  jewellery:Partial<Record<Facet,string[]>>;
  fabrics: string[];
  occasions: string[];
}


/** Prefer an available variant within the filtered Main Color group, then photos and original order. */
function pickRepresentative(list: ProductVariant[]): ProductVariant {
  const noImg = (v: ProductVariant) => (v.images && v.images.length > 0 ? 0 : 1);
  const time = (v: ProductVariant) => new Date(v.created_at).getTime() || 0;
  const unavailable = (v: ProductVariant) => v.is_available && v.stock_quantity > 0 ? 0 : 1;
  return list.slice().sort((a, b) => unavailable(a) - unavailable(b) || noImg(a) - noImg(b) || (a.sort_order ?? 0) - (b.sort_order ?? 0) || time(a) - time(b))[0];
}

/**
 * One card per MAIN colour of a design. Variations of the same Main Color (Red: maroon, wine) are ONE card;
 * the variation colours only appear on the product's final page.
 */
export function groupByMainColor(product: ProductWithVariants, variants: ProductVariant[]): ListingCard[] {
  const groups = new Map<string, ProductVariant[]>();
  for (const v of variants) {
    const k = mainColorKey(v);
    const list = groups.get(k);
    if (list) list.push(v);
    else groups.set(k, [v]);
  }
  return Array.from(groups.values()).map((list) => ({ product, variant: pickRepresentative(list) }));
}

/** Every active colour of the design that shares this card's Main Color (their ratings make the card's rating). */
export function groupVariantIds(product: ProductWithVariants, variant: ProductVariant): string[] {
  const key = mainColorKey(variant);
  return product.variants.filter((v) => v.active && mainColorKey(v) === key).map((v) => v.id);
}

/** Effective (sale-aware) minimum price across a product's active variants. */
export function effectivePrice(variant: ProductVariant): number {
  return Number(variant.sale_price ?? variant.price);
}

/**
 * A variant's actual collection: its own collection_id if set, otherwise it
 * inherits the parent design's collection. Same override pattern already
 * used for per-variant description/bullet_points (see migrations 0006/0008).
 */
export function variantCollectionId(
  product: Pick<Product, "collection_id">,
  variant: Pick<ProductVariant, "collection_id">
): string | null {
  return variant.collection_id ?? product.collection_id ?? null;
}

/**
 * Sizes a variant is available in. Stored as free text in attributes.size,
 * either one size ("M") or a list ("S, M, L, XL"). Empty for products that
 * have no sizes at all (most sarees, dupattas).
 */
export function variantSizes(variant: Pick<ProductVariant, "attributes">): string[] {
  const raw = variant.attributes?.size;
  if (!raw) return [];
  return raw
    .split(/[,/|]/)
    .map((x) => x.trim().toUpperCase())
    .filter(Boolean);
}

const SIZE_ORDER = ["XXS", "XS", "S", "M", "L", "XL", "XXL", "2XL", "3XL", "4XL", "5XL", "FREE SIZE", "FREE"];

/** Distinct sizes across the active variants, in S→XL order (unknown labels last, A→Z). */
function collectSizes(variants: ProductVariant[]): string[] {
  const set = new Set<string>();
  variants.forEach((v) => variantSizes(v).forEach((x) => set.add(x)));
  const rank = (x: string) => {
    const i = SIZE_ORDER.indexOf(x);
    return i === -1 ? SIZE_ORDER.length : i;
  };
  return Array.from(set).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, undefined, { numeric: true }));
}

export function productMinPrice(product: ProductWithVariants): number {
  const active = product.variants.filter((v) => v.active);
  if (!active.length) return 0;
  return Math.min(...active.map(effectivePrice));
}

export function productColors(product: ProductWithVariants): { color: string; hex: string | null }[] {
  const seen = new Map<string, string | null>();
  for (const v of product.variants) {
    if (v.color && v.active) seen.set(v.color, v.color_hex);
  }
  return Array.from(seen.entries()).map(([color, hex]) => ({ color, hex }));
}

async function lookupText(term: string) {
  const ids = (table: string, column: string) => readPages<{ id: string }>(after => {
    let query = supabase.from(table).select("id").eq("active", true)
      .ilike(column, "%" + term + "%").order("id").limit(500);
    if (after) query = query.gt("id", after);
    return query;
  });
  const [p,v] = await Promise.all([ids("products","description"), ids("product_variants","search_keywords")]);
  return { products: new Set(p.map(x => x.id)), variants: new Set(v.map(x => x.id)) };
}

let previous: { term: string; at: number; request: ReturnType<typeof lookupText> } | undefined;
function textHits(raw: string) {
  const term = raw.replace(/[%_*\\]/g, " ").trim().toLowerCase();
  if (!previous || term !== previous.term || Date.now() - previous.at >= FEED_TTL_MS) {
    const request = lookupText(term).catch(error => {
      if (previous?.request === request) previous = undefined;
      throw error;
    });
    previous = { term, at: Date.now(), request };
  }
  return previous.request;
}

export async function fetchProducts(filters: ProductFilters = {}, resolved: { categoryId?: string; collectionId?: string } = {}): Promise<ProductFilterResult> {
  const { categorySlug, collectionSlug, search, page = 1, pageSize = 24 } = filters;
  const empty: ProductFilterResult = { cards: [], total: 0, colors: [], sizes: [], jewellery:{},fabrics: [], occasions: [] };

  // Category / collection pages: ONE lean list of all cards (the same list Home uses: from our own server's
  // 2-minute cache, never a per-visitor Supabase download) and every filter / sort / page is done here, per COLOUR.
  // Search reuses this feed and supplements it with description and keyword IDs.
  let categoryId: string | null = resolved.categoryId ?? null;
  if (categorySlug && !categoryId) {
    const { data: cat, error } = await supabase.from("categories").select("id").eq("slug", categorySlug).eq("active", true).maybeSingle();
    if (error) throw error;
    if (!cat) return empty;
    categoryId = cat.id;
  }
  let collectionId: string | null = resolved.collectionId ?? null;
  if (collectionSlug && !collectionId) {
    const { data: col, error } = await supabase.from("collections").select("id").eq("slug", collectionSlug).eq("active", true).maybeSingle();
    if (error) throw error;
    if (!col) return empty;
    collectionId = col.id;
  }

  // Search the shared feed for mixed terms (colour + fabric + name). Only
  // request IDs for text not in the feed, once per submitted query.
  const term = (search || "").trim().slice(0,80);
  const tokens = words(term);
  if (term && !tokens.length) return empty;
  const [feed, extra] = await Promise.all([loadCardFeed(), term ? textHits(term) : null]);
  let parents = feed.filter(p => p.active);
  if (categoryId) parents = parents.filter((p) => p.category_id === categoryId);

  // Every active colour of every design (variation colours included); they are merged into ONE card per
  // Main Color further down, after the filters have picked the matching colours.
  let rows: { product: ProductWithVariants; variant: ProductVariant }[] = parents.flatMap((p) =>
    p.variants
      .filter((v) => v.active && (!collectionId || variantCollectionId(p, v) === collectionId))
      .map((variant) => ({ product: p, variant }))
  );

  if (extra) {
    const sku = term.toLowerCase();
    const exact = rows.filter(({variant}) => variant.sku?.toLowerCase() === sku);
    rows = exact.length ? exact : rows.filter(({product, variant}) =>
      extra.products.has(product.id) || extra.variants.has(variant.id) ||
      product.name.toLowerCase().includes(sku) || product.brand?.toLowerCase().includes(sku) ||
      matchesVariant(tokens, product, variant));
  }
  const jewellery=Object.fromEntries(facets.map(key=>[key,choices(rows.map(r=>r.variant.attributes?.[key]))]));
  const fabrics = choices(rows.map(r => r.variant.fabric_type));
  const occasions = choices(rows.map(r => r.variant.best_for));
  // Only explicitly assigned Main Colors are filter options.
  const mainColors = new Set<string>();
  for (const { variant } of rows) {
    if (variant.color_group?.trim()) mainColors.add(mainColorLabel(variant));
  }
  const colors = Array.from(mainColors).sort((a, b) => a.localeCompare(b));
  const sizes = collectSizes(rows.map(({ variant }) => variant));

  if (facets.some(key=>filters[key])) rows=rows.filter(({variant})=>facets.every(key=>hasValue(variant.attributes?.[key]??null,filters[key])));
  if (filters.fabric || filters.occasion) rows = rows.filter(({variant}) =>
    hasValue(variant.fabric_type, filters.fabric) && hasValue(variant.best_for, filters.occasion));
  if (filters.color) {
    const want = filters.color.trim().toLowerCase();
    rows = rows.filter(({ variant }) =>
      !!variant.color_group?.trim() && mainColorLabel(variant).toLowerCase() === want
    );
  }
  if (filters.size) {
    const wanted = filters.size.toUpperCase();
    rows = rows.filter((c) => variantSizes(c.variant).includes(wanted));
  }
  if (filters.inStockOnly) rows = rows.filter((c) => c.variant.is_available && c.variant.stock_quantity > 0);
  if (typeof filters.minPrice === "number") rows = rows.filter((c) => effectivePrice(c.variant) >= (filters.minPrice as number));
  if (typeof filters.maxPrice === "number") rows = rows.filter((c) => effectivePrice(c.variant) <= (filters.maxPrice as number));

  // Back to cards: one per design per Main Color.
  const byProduct = new Map<string, { product: ProductWithVariants; variants: ProductVariant[] }>();
  rows.forEach((r) => {
    const entry = byProduct.get(r.product.id);
    if (entry) entry.variants.push(r.variant);
    else byProduct.set(r.product.id, { product: r.product, variants: [r.variant] });
  });
  let cards: ListingCard[] = Array.from(byProduct.values()).flatMap((e) => groupByMainColor(e.product, e.variants));

  const t = (c: ListingCard) => new Date(c.variant.created_at).getTime() || 0;
  if (filters.sort === "price-asc") cards = cards.slice().sort((a, b) => effectivePrice(a.variant) - effectivePrice(b.variant));
  else if (filters.sort === "price-desc") cards = cards.slice().sort((a, b) => effectivePrice(b.variant) - effectivePrice(a.variant));
  else if (filters.sort === "rating") {
    // Top Rated: highest average rating of the card's Main Color first. Cards nobody has rated go to the
    // bottom; equal ratings (and unrated cards) keep the default "newest first" order (the sort is stable).
    const summary = await loadRatingSummary();
    const rate = (c: ListingCard) => ratingFor(summary, c.product.id, groupVariantIds(c.product, c.variant)) ?? -1;
    cards = cards.slice().sort((a, b) => t(b) - t(a)).sort((a, b) => rate(b) - rate(a));
  } else {
    // newest / relevance: newest card first (same as the home page), so a new Main Color added to an old design shows at the top.
    cards = cards.slice().sort((a, b) => t(b) - t(a));
  }

  const start = (page - 1) * pageSize;
  return { cards: cards.slice(start, start + pageSize), total: cards.length, colors, sizes, jewellery, fabrics, occasions };
}

// Start the product read while the route chunk downloads. Consume it once;
// subsequent visits still fetch current stock and prices.
let opening: {slug: string; at: number; result: Promise<ProductWithVariants | null>} | undefined;
export function prepareProduct(slug: string) {
  const result = readProduct(slug);
  opening = {slug, at: Date.now(), result};
  result.catch(() => { if (opening?.result === result) opening = undefined; });
}

export function fetchProductBySlug(slug: string) {
  const pending = opening;
  opening = undefined;
  return pending && pending.slug === slug && Date.now() - pending.at < 10000 ? pending.result : readProduct(slug);
}

async function readProduct(slug: string): Promise<ProductWithVariants | null> {
  const { data, error } = await supabase.from("products").select(PRODUCT_SELECT).eq("slug", slug).eq("active", true).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return sortVariantImages(data as ProductWithVariants);
}

export interface ParentOption {
  id: string;
  name: string;
  parent_sku: string | null;
  category_id: string | null;
  collection_id: string | null;
  slug: string;
  variants: Pick<ProductVariant, "id" | "color" | "sku">[];
}

/** All parents (groups) for the "which parent?" picker in Admin -> New listing. */
export async function fetchParentOptions(): Promise<ParentOption[]> {
  const { data, error } = await supabase
    .from("products")
    .select("id,name,parent_sku,category_id,collection_id,slug,variants:product_variants(id,color,sku)")
    .order("name")
    .limit(2000);
  if (error) throw error;
  return (data || []) as ParentOption[];
}

/** Creates a parent (group only: no photos, no price). Short web address from name + parent SKU. */
export async function createParent(input: {
  name: string;
  parent_sku: string;
  category_id: string | null;
  collection_id: string | null;
  brand: string;
}): Promise<Product> {
  const base = shortSlug(input.name, input.parent_sku) || "product";
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= 5; attempt++) {
    const slug = attempt === 1 ? base : `${base}-${attempt}`;
    const { data, error } = await supabase
      .from("products")
      .insert({ ...input, slug, bullet_points: [], active: true })
      .select()
      .single();
    if (!error) return data as Product;
    lastError = error;
    // 23505 = unique violation; only the slug is worth retrying (parent SKU clash must be reported).
    if ((error as { code?: string }).code !== "23505" || !/slug/i.test(error.message || "")) break;
  }
  throw lastError;
}

/** The newest colour of a parent, used to pre-fill "Aur ek colour jodo". */
export async function fetchLastVariantOf(productId: string): Promise<ProductVariant | null> {
  const { data, error } = await supabase
    .from("product_variants")
    .select("*")
    .eq("product_id", productId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return (data as ProductVariant) || null;
}

/** The current slug of a product that used to have `oldSlug` as its web address (or null). */
export async function fetchSlugForOldSlug(oldSlug: string): Promise<string | null> {
  const { data, error } = await supabase.from("products").select("slug").contains("old_slugs", [oldSlug]).eq("active", true).limit(1).maybeSingle();
  if (error) throw error;
  return data?.slug ?? null;
}

export interface SimilarItem {
  product: ProductWithVariants;
  variant: ProductVariant;
}

export interface HomeCollectionRow {
  collection: Collection;
  /** First `perCollection` colours, newest first. */
  items: SimilarItem[];
  /** Everything in the collection — drives the "More products" button. */
  total: number;
}

export async function fetchPurchasableCategoryIds(): Promise<Set<string>> {
  const products = await loadCardFeed();
  return new Set(products.flatMap((product) =>
    product.active && product.category_id &&
    product.variants.some((variant) => variant.active && variant.is_available && variant.stock_quantity > 0)
      ? [product.category_id]
      : []
  ));
}

export interface HomeFeed {
  latest: SimilarItem[];
  collectionRows: HomeCollectionRow[];
  hasPurchasableProducts: boolean;
}

/**
 * Everything the homepage product sections need, from ONE query: the newest
 * `latestCount` colours across the store, plus the newest `perCollection`
 * colours of every collection. Each colour is its own tile (same as the rest
 * of the storefront), and a colour belongs to a collection by its own
 * collection_id, falling back to its design's (see variantCollectionId).
 *
 * Fetches all active designs rather than a capped page, so a colour freshly
 * added to an old design still lands in "latest". Fine at today's catalogue
 * size; if it grows into the thousands, move this to a server-side view.
 */
export async function fetchHomeFeed(
  collections: Collection[],
  opts: { latestCount?: number; perCollection?: number; categoryId?: string } = {}
): Promise<HomeFeed> {
  const { latestCount = 12, perCollection = 8, categoryId } = opts;

  const data = await loadCardFeed();

  // One card per design per Main Color (variations of a Main Color are one card). A collection gets its own cards,
  // because a single colour can sit in a different collection than the rest of its design.
  const pool: SimilarItem[] = [];
  let hasPurchasableProducts = false;
  const byCollection = new Map<string, SimilarItem[]>();
  data.forEach((product) => {
    if (categoryId && product.category_id !== categoryId) return; // category page: only this category
    const active = product.variants.filter((v) => v.active && v.is_available && v.stock_quantity > 0);
    if (active.length) hasPurchasableProducts = true;
    pool.push(...groupByMainColor(product, active));
    const perCollection = new Map<string, ProductVariant[]>();
    active.forEach((v) => {
      const cid = variantCollectionId(product, v);
      if (!cid) return;
      const list = perCollection.get(cid);
      if (list) list.push(v);
      else perCollection.set(cid, [v]);
    });
    perCollection.forEach((vs, cid) => {
      const list = byCollection.get(cid) ?? [];
      list.push(...groupByMainColor(product, vs));
      byCollection.set(cid, list);
    });
  });
  const newestFirst = (a: SimilarItem, b: SimilarItem) => new Date(b.variant.created_at).getTime() - new Date(a.variant.created_at).getTime();
  pool.sort(newestFirst);
  byCollection.forEach((list) => list.sort(newestFirst));

  const collectionRows: HomeCollectionRow[] = [];
  collections.forEach((collection) => {
    const all = byCollection.get(collection.id) || [];
    if (all.length) collectionRows.push({ collection, items: all.slice(0, perCollection), total: all.length });
  });

  return { latest: pool.slice(0, latestCount), collectionRows, hasPurchasableProducts };
}

/** Deterministic ranking over the full active catalogue. One card per Main Color. */
export function rankSimilarVariants(all: ProductWithVariants[], currentVariantId: string, limit = 8): SimilarItem[] {
  const currentProduct = all.find((p) => p.active && p.variants.some((v) => v.active && v.id === currentVariantId));
  const current = currentProduct?.variants.find((v) => v.id === currentVariantId);
  if (!currentProduct || !current) return [];
  const currentKey = mainColorKey(current);
  const norm = (value: string | null | undefined) => (value || "").trim().toLowerCase().replace(/\s+/g, " ");
  const matches = (a: string | null | undefined, b: string | null | undefined) => !!norm(a) && norm(a) === norm(b);
  const price = effectivePrice(current);
  const collection = variantCollectionId(currentProduct, current);
  const pool = all.filter((p) => p.active).flatMap((product) => {
    const sorted = sortVariantImages(product);
    return groupByMainColor(sorted, sorted.variants.filter((v) =>
      v.active && v.id !== currentVariantId && !(product.id === currentProduct.id && mainColorKey(v) === currentKey)
    ));
  });
  function rank(item: SimilarItem) {
    const { product, variant } = item;
    const available = variant.is_available && variant.stock_quantity > 0;
    const sameDesign = product.id === currentProduct!.id;
    const category = !!currentProduct!.category_id && product.category_id === currentProduct!.category_id;
    const sameCollection = !!collection && variantCollectionId(product, variant) === collection;
    const fabric = matches(current!.fabric_type, variant.fabric_type);
    const occasion = matches(current!.best_for, variant.best_for);
    const candidatePrice = effectivePrice(variant);
    const priceDistance = price > 0 && candidatePrice > 0 ? Math.abs(Math.log(candidatePrice / price)) : Infinity;
    // Category (and sibling designs) dominate other relevance signals, stock comes first.
    return { available: Number(available), relevance: Number(sameDesign)*100 + Number(category)*40 + Number(fabric)*12 + Number(occasion)*8 + Number(sameCollection)*4, priceDistance };
  }
  return pool.map((item) => ({ item, rank: rank(item) })).sort((a,b) =>
    b.rank.available - a.rank.available ||
    b.rank.relevance - a.rank.relevance ||
    (a.rank.priceDistance === b.rank.priceDistance ? 0 : a.rank.priceDistance - b.rank.priceDistance) ||
    (Date.parse(b.item.variant.created_at) || 0) - (Date.parse(a.item.variant.created_at) || 0) ||
    a.item.variant.id.localeCompare(b.item.variant.id)
  ).slice(0, Math.max(0, Math.floor(limit))).map(({item}) => item);
}

export async function fetchSimilarVariants(currentVariantId: string, limit = 8): Promise<SimilarItem[]> {
  return rankSimilarVariants(await loadCardFeed(), currentVariantId, limit);
}

export async function fetchVariantById(id: string): Promise<ProductVariant | null> {
  const { data, error } = await supabase
    .from("product_variants")
    .select("*, images:product_images(*), product:products(*)")
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  return data as ProductVariant | null;
}

// ---------------------------------------------------------------------------
// Admin CRUD
// ---------------------------------------------------------------------------
export async function fetchProductByIdAdmin(id: string): Promise<ProductWithVariants | null> {
  const { data, error } = await supabase.from("products").select(PRODUCT_SELECT).eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return sortVariantImages(data as ProductWithVariants);
}

/** Every parent with all its colours, read in pages of 500 (the database returns at most 1000 rows per request). */
export async function fetchAllProductsPaged(): Promise<ProductWithVariants[]> {
  const out: ProductWithVariants[] = [];
  for (let from = 0; from < 20000; from += 500) {
    const { data, error } = await supabase.from("products").select(PRODUCT_SELECT).order("created_at", { ascending: false }).order("id").range(from, from + 499);
    if (error) throw error;
    out.push(...(((data || []) as ProductWithVariants[]).map(sortVariantImages)));
    if (!data || data.length < 500) break;
  }
  return out;
}

export async function fetchAllProductsAdmin(): Promise<ProductWithVariants[]> {
  const { data, error } = await supabase.from("products").select(PRODUCT_SELECT).order("created_at", { ascending: false });
  if (error) throw error;
  return ((data || []) as ProductWithVariants[]).map(sortVariantImages);
}

export async function upsertProduct(product: Partial<Product>) {
  const { category: _category, collection: _collection, variants: _variants, ...payload } = product;
  const { data, error } = await supabase.from("products").upsert(payload).select().single();
  if (error) throw error;
  return data as Product;
}

/**
 * Partial update for an EXISTING product only (id required). Uses `.update()`
 * instead of `.upsert()` — upsert plans an INSERT-on-conflict first, which
 * fails NOT NULL checks (e.g. `slug`) when the payload only has a couple of
 * fields. Use this for quick inline edits (collection, active toggle, etc.).
 */
export async function updateProductQuick(
  id: string,
  patch: Partial<Pick<Product, "collection_id" | "category_id" | "active">>
) {
  const { data, error } = await supabase.from("products").update(patch).eq("id", id).select().single();
  if (error) throw error;
  return data as Product;
}

export async function deleteProduct(id: string) {
  // Collect this product's image files first so they don't stay in storage (and cost space) after it is gone.
  // A big photo that an old order still shows (order_items.image_url) is NOT removed, otherwise My Orders and the
  // admin order page would show a broken picture. If this cannot be checked, no big photo is removed at all.
  let filePaths: string[] = [];
  try {
    const { data: vars } = await supabase.from("product_variants").select("id").eq("product_id", id);
    const ids = (vars || []).map((v: { id: string }) => v.id);
    if (ids.length) {
      const { data: imgs, error: imgError } = await supabase.from("product_images").select("url, thumb_path").in("variant_id", ids);
      if (imgError) throw imgError;
      const { data: used, error: usedError } = await supabase.from("order_items").select("image_url").in("variant_id", ids);
      const keepUrls = new Set((used || []).map((u: { image_url: string | null }) => u.image_url).filter(Boolean));
      const canJudgeFull = !usedError;
      for (const i of (imgs || []) as { url: string; thumb_path?: string | null }[]) {
        if (i.thumb_path) filePaths.push(i.thumb_path); // thumbnails are only used by the storefront
        if (canJudgeFull && !keepUrls.has(i.url)) {
          const path = i.url.split("/product-images/")[1];
          if (path) filePaths.push(decodeURIComponent(path.split("?")[0]));
        }
      }
    }
  } catch {
    filePaths = []; /* cleanup is best-effort; never block the delete */
  }
  const { error } = await supabase.from("products").delete().eq("id", id);
  if (error) throw error;
  if (filePaths.length) await supabase.storage.from("product-images").remove(filePaths).catch(() => {});
}

export async function upsertVariant(variant: Partial<ProductVariant>) {
  const { images: _images, collection: _collection, ...payload } = variant;
  const { data, error } = await supabase.from("product_variants").upsert(payload).select().single();
  if (error) throw error;
  return data as ProductVariant;
}

/**
 * Partial update for an EXISTING variant only (id required) — same reasoning
 * as `updateProductQuick`. Use this for quick inline edits (price, collection).
 */
/** What the page saw when it was opened. A save is refused when the database no longer has these values. */
export type VariantGuard = { price?: number; sale_price?: number | null; stock_quantity?: number; updated_at?: string };

/** Thrown when a colour was changed by someone/something else (e.g. a new order took stock) after the page was opened. */
export class VariantConflictError extends Error {
  constructor() {
    super("Ye colour beech me badal gaya (naya order ya dusra edit). Page refresh karke dobara karo.");
  }
}

export async function updateVariantQuick(
  id: string,
  patch: Partial<Pick<ProductVariant, "price" | "sale_price" | "collection_id" | "stock_quantity" | "color_group" | "color">>,
  guard?: VariantGuard
) {
  // Availability always follows stock — any path that changes stock_quantity
  // (quick-edit here, or the full product form) must keep is_available in
  // sync, since the storefront's "Out of stock" badge reads is_available.
  const fullPatch: Partial<ProductVariant> = { ...patch };
  const validMoney = (value: number) => Number.isFinite(value) && value > 0 && value < 100_000_000 && Math.abs(value * 100 - Math.round(value * 100)) < 0.000001;
  if (patch.price !== undefined && !validMoney(patch.price)) throw new Error("Enter a valid positive MRP (up to two decimals).");
  if (patch.sale_price !== undefined && patch.sale_price !== null && !validMoney(patch.sale_price)) throw new Error("Enter a valid positive selling price (up to two decimals).");
  const mrp = patch.price ?? guard?.price;
  const sale = patch.sale_price !== undefined ? patch.sale_price : guard?.sale_price;
  if (sale != null && mrp !== undefined && sale > mrp) throw new Error("Selling price cannot exceed MRP.");
  if (patch.stock_quantity !== undefined && (!Number.isInteger(patch.stock_quantity) || patch.stock_quantity < 0 || patch.stock_quantity > 999999)) throw new Error("Stock must be a whole number from 0 to 999999.");
  if (patch.price !== undefined || patch.sale_price !== undefined) {
    if (!("discount_percent" in patch)) fullPatch.discount_percent = null;
    if (!("discount_amount" in patch)) fullPatch.discount_amount = null;
  }
  if (patch.stock_quantity !== undefined) {
    fullPatch.is_available = patch.stock_quantity > 0;
  }
  let q = supabase.from("product_variants").update(fullPatch).eq("id", id);
  // Compare-and-swap: only write if the guarded columns still hold what the page saw.
  if (guard) {
    if (guard.updated_at !== undefined) q = q.eq("updated_at", guard.updated_at);
    if (guard.price !== undefined) q = q.eq("price", guard.price);
    if (guard.sale_price !== undefined) q = guard.sale_price === null ? q.is("sale_price", null) : q.eq("sale_price", guard.sale_price);
    if (guard.stock_quantity !== undefined) q = q.eq("stock_quantity", guard.stock_quantity);
  }
  const { data, error } = await q.select();
  if (error) throw error;
  if (!data || data.length === 0) {
    if (guard) throw new VariantConflictError();
    throw new Error("Variant not found");
  }
  return data[0] as ProductVariant;
}

/**
 * Full product form: saves ONLY the fields that were changed in the form, and refuses (VariantConflictError)
 * when price / sale price / stock changed in the database meanwhile.
 */
export async function updateVariantFromForm(original: ProductVariant, edited: ProductVariant) {
  const skip = new Set(["images", "collection", "id", "created_at", "updated_at", "product", "is_available"]);
  const patch: Record<string, unknown> = {};
  for (const key of Object.keys(edited) as (keyof ProductVariant)[]) {
    if (skip.has(key as string)) continue;
    if (JSON.stringify(edited[key] ?? null) !== JSON.stringify(original[key] ?? null)) patch[key] = edited[key];
  }
  const guard: VariantGuard = { updated_at: original.updated_at };
  if ("price" in patch || "sale_price" in patch) {
    guard.price = original.price;
    guard.sale_price = original.sale_price ?? null;
  }
  if ("stock_quantity" in patch) guard.stock_quantity = original.stock_quantity;
  if (!Object.keys(patch).length) return original;
  return updateVariantQuick(original.id, patch as Partial<ProductVariant> as never, guard);
}

/** Bulk "Save All" for the admin SKU-search quick-edit table. Each row is
 * saved independently so one bad row (e.g. a duplicate SKU conflict) doesn't
 * block the rest — failures are returned, not thrown. */
export async function updateVariantsBulk(
  edits: { id: string; patch: Partial<Pick<ProductVariant, "price" | "sale_price" | "collection_id" | "stock_quantity">>; guard?: VariantGuard }[]
): Promise<{ succeeded: string[]; failed: { id: string; error: string }[] }> {
  const results = await Promise.allSettled(edits.map((e) => updateVariantQuick(e.id, e.patch, e.guard)));
  const succeeded: string[] = [];
  const failed: { id: string; error: string }[] = [];
  results.forEach((r, i) => {
    if (r.status === "fulfilled") succeeded.push(edits[i].id);
    else failed.push({ id: edits[i].id, error: r.reason instanceof Error ? r.reason.message : String(r.reason) });
  });
  return { succeeded, failed };
}

/** Publish only the draft created by the current New Listing operation. */
export async function publishVariantDraft(id: string, productId: string, sku: string) {
  const { data, error } = await supabase.from("product_variants").update({ active: true })
    .eq("id", id).eq("product_id", productId).eq("sku", sku).eq("active", false).select().maybeSingle();
  if (error) throw error;
  if (!data) throw new VariantConflictError();
  return data as ProductVariant;
}

export async function deleteVariant(id: string) {
  const { error } = await supabase.from("product_variants").delete().eq("id", id);
  if (error) throw error;
}

export async function addVariantImage(image: {
  variant_id: string;
  storage_path: string;
  url: string;
  thumb_path?: string | null;
  thumb_url?: string | null;
  alt_text?: string;
  sort_order?: number;
}) {
  const { data, error } = await supabase.from("product_images").insert(image).select().single();
  if (error) throw error;
  return data;
}

export async function deleteVariantImage(id: string) {
  // The thumbnail is used only by the storefront, so it can go with the row. The full photo is left as it was
  // (old orders may still show it).
  let thumbPath: string | null = null;
  try {
    const { data } = await supabase.from("product_images").select("thumb_path").eq("id", id).maybeSingle();
    thumbPath = (data as { thumb_path?: string | null } | null)?.thumb_path || null;
  } catch {
    /* best effort */
  }
  const { error } = await supabase.from("product_images").delete().eq("id", id);
  if (error) throw error;
  if (thumbPath) await supabase.storage.from("product-images").remove([thumbPath]).catch(() => {});
}

/** Persist a new left-to-right order for a variant's photos. The first id in
 * the array becomes sort_order 0 — that's the one the storefront (gallery
 * default, product card thumbnail) shows first. */
export async function reorderVariantImages(orderedImageIds: string[]): Promise<void> {
  const results = await Promise.allSettled(
    orderedImageIds.map(async (id, index) => {
      const { data, error } = await supabase.from("product_images").update({ sort_order: index }).eq("id", id).select("id").maybeSingle();
      if (error) throw error;
      if (!data) throw new Error("Image not found");
    })
  );
  const failed = results.find((r) => r.status === "rejected");
  if (failed) throw new Error("Could not save the new image order");
}

export async function uploadProductImage(
  original: File,
  variantId: string
): Promise<{ path: string; url: string; thumb_path: string | null; thumb_url: string | null }> {
  const file = await resizeImage(original, 1600);
  const ext = file.name.split(".").pop();
  const path = `${variantId}/${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage.from("product-images").upload(path, file, { upsert: false, cacheControl: "31536000" });
  if (error) throw error;
  const { data } = supabase.storage.from("product-images").getPublicUrl(path);

  // Small copy for cards/cart. Best effort: if it fails the full photo is simply used everywhere (nothing breaks).
  let thumb_path: string | null = null;
  let thumb_url: string | null = null;
  try {
    const small = await resizeImage(original, THUMB_SIDE, THUMB_QUALITY);
    if (small !== original && small.type === "image/webp") {
      const tPath = `${variantId}/thumb-${crypto.randomUUID()}.webp`;
      const up = await supabase.storage.from("product-images").upload(tPath, small, { upsert: false, cacheControl: "31536000" });
      if (!up.error) {
        thumb_path = tPath;
        thumb_url = supabase.storage.from("product-images").getPublicUrl(tPath).data.publicUrl;
      }
    }
  } catch {
    /* ignore */
  }
  return { path, url: data.publicUrl, thumb_path, thumb_url };
}
