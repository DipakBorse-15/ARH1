import {facets} from "@/lib/jewellery";
import { filterParams, pageLinks, readFilters } from "@/lib/discovery";
import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { SEO } from "@/components/ui/SEO";
import { ProductGrid } from "@/components/product/ProductGrid";
import { FilterPanel, SortDropdown } from "@/components/product/FilterSort";
import { LoadingState, ErrorState } from "@/components/ui/States";
import { fetchCategoryBySlug } from "@/services/categories";
import { fetchCollectionBySlug, fetchSlugForOldCollectionSlug } from "@/services/collections";
import { fetchProducts, type ListingCard, type ProductFilterResult } from "@/services/products";
import { friendlyError } from "@/lib/supabase";
import { categoryHref } from "@/lib/categoryLinks";
import { listingSeoDescription } from "@/lib/seoText";
import type { Category, Collection } from "@/types";

type Mode = "category" | "collection" | "search";

const PAGE_SIZE = 24; // colour cards per page (divides evenly into 2, 3 and 4 columns)

// Old category URLs (before the 6-category restructure) keep working.
const LEGACY_CATEGORY_SLUGS: Record<string, string> = {
  saree: "sarees",
  kurti: "kurties-kurta-sets",
  "kurta-set-with-dupatta": "kurties-kurta-sets",
};

export function ProductListingPage({ mode }: { mode: Mode }) {
  const { slug } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const query = (searchParams.get("q") || "").trim().slice(0,80);
  // "More Products" from a category page opens the collection narrowed to that category.
  const categoryParam = searchParams.get("category") || undefined;

  const [taxonomy, setTaxonomy] = useState<Category | Collection | null>(null);
  const [cards, setCards] = useState<ListingCard[]>([]);
  const [options, setOptions] = useState<Pick<ProductFilterResult, "colors" | "sizes" | "jewellery" | "fabrics" | "occasions"> & {key:string}>();
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const filters = readFilters(searchParams);
  const pageKey = JSON.stringify([mode, slug, query, categoryParam]);
  const requestId = useRef(0);
  const resolved = useRef<{key: string; value: Category | Collection} | null>(null);
  function setFilters(next: typeof filters) {
    setSearchParams(filterParams(searchParams, next));
  }

  useEffect(() => {
    load();
    return () => { requestId.current++; };
  }, [pageKey, searchParams]);

  function applyResult(res: ProductFilterResult) {
    const last = Math.max(1, Math.ceil(res.total / PAGE_SIZE));
    if ((filters.page || 1) > last) {
      setSearchParams(filterParams(searchParams, { ...filters, page: last }), { replace: true });
      return;
    }
    setCards(res.cards);
    setTotal(res.total);
    setOptions({ key: pageKey, colors: res.colors, sizes: res.sizes, jewellery:res.jewellery, fabrics: res.fabrics, occasions: res.occasions });
  }

  async function load() {
    const myId = ++requestId.current;
    const stale = () => myId !== requestId.current;
    setLoading(true);
    setError(null);
    const known = resolved.current?.key === pageKey ? resolved.current.value : null;
    if (!known) setTaxonomy(null);
    try {
      if (mode === "category" && slug) {
        const cat = known ?? await fetchCategoryBySlug(slug);
        if (stale()) return;
        setTaxonomy(cat);
        if (cat) resolved.current = {key: pageKey, value: cat};
        if (!cat) {
          setCards([]);
          setTotal(0);
          return;
        }
        const res = await fetchProducts({ ...filters, categorySlug: slug }, { categoryId: cat.id });
        if (stale()) return;
        applyResult(res);
      } else if (mode === "collection" && slug) {
        const col = known ?? await fetchCollectionBySlug(slug);
        if (stale()) return;
        if (!col) {
          // Old web address of a collection whose slug was corrected: send the visitor to the new one.
          const newSlug = await fetchSlugForOldCollectionSlug(slug).catch(() => null);
          if (stale()) return;
          if (newSlug && newSlug !== slug) {
            navigate(`/collection/${newSlug}${window.location.search}`, { replace: true });
            return;
          }
        }
        setTaxonomy(col);
        if (col) resolved.current = {key: pageKey, value: col};
        if (!col) {
          setCards([]);
          setTotal(0);
          return;
        }
        const res = await fetchProducts({ ...filters, collectionSlug: slug, categorySlug: categoryParam }, { collectionId: col.id });
        if (stale()) return;
        applyResult(res);
      } else {
        const res = await fetchProducts({ ...filters, search: query });
        if (stale()) return;
        applyResult(res);
      }
    } catch (err) {
      if (!stale()) setError(friendlyError(err, "Could not load products."));
    } finally {
      if (!stale()) setLoading(false);
    }
  }

  // Colour / size choices come with every result and cover the whole category / collection, so picking one colour
  // does not make the other colours disappear from the list.
  const optionsForPage = options?.key === pageKey ? options : undefined;
  const panel = <FilterPanel filters={filters} availableColors={optionsForPage?.colors ?? []}
    availableSizes={optionsForPage?.sizes} fabrics={optionsForPage?.fabrics}
    jewellery={optionsForPage?.jewellery} occasions={optionsForPage?.occasions} onChange={setFilters} />;
  const filtersActive = !!(facets.some(k=>filters[k])||filters.fabric || filters.occasion || filters.color || filters.size || filters.inStockOnly || typeof filters.minPrice === "number" || typeof filters.maxPrice === "number");

  const heading = mode !== "search" ? taxonomy?.name || "Products"
    : query ? `Search results for "${query}"` : filters.fabric || filters.occasion || "All products";
  const previews = loading && mode === "category" && !filtersActive && filters.sort === "newest" && filters.page === 1
    ? Array.from(document.querySelectorAll<HTMLLinkElement>("link[data-category-cover]"))
        .filter(link => link.dataset.categoryCover === slug)
    : [];
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  if (mode === "category" && slug && LEGACY_CATEGORY_SLUGS[slug]) {
    return <Navigate to={categoryHref(LEGACY_CATEGORY_SLUGS[slug])} replace />;
  }

  if ((mode === "category" || mode === "collection") && !loading && !taxonomy && !error) {
    return (
      <>
        <SEO title="Page not found" canonicalPath="/404" />
        <ErrorState message="This page could not be found." />
      </>
    );
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <SEO title={heading} description={listingSeoDescription(heading, taxonomy?.description)} canonicalPath={mode === "search" ? "/search" : `/${mode}/${slug || ""}${mode === "category" ? "/all" : ""}`} />
      <h1 className="mb-1 break-words font-serif text-3xl font-semibold text-stone-900">{heading}</h1>
      {mode !== "search" && (taxonomy?.description || (loading && !taxonomy)) && (
        <p className="mb-6 min-h-5 max-w-2xl text-sm text-stone-600">{taxonomy?.description}</p>
      )}
      {mode === "search" && (
        <form key={query} onSubmit={e => {
          e.preventDefault();
          setSearchParams({ q: String(new FormData(e.currentTarget).get("q") || "").trim() });
        }} className="my-4 flex gap-2">
          <input type="search" name="q" defaultValue={query} maxLength={80} aria-label="Search catalogue"
            className="min-w-0 flex-1 rounded-full border px-4" placeholder="Search by style, fabric, colour or SKU" />
          <button className="rounded-full bg-rose-900 px-5 py-2 text-white">Search</button>
        </form>
      )}
      {filtersActive && <div className="my-4 flex flex-wrap items-center gap-2 text-sm">
        {([...facets,"fabric","occasion","color","size","inStockOnly","minPrice","maxPrice"] as const).map(key => {
          const value = filters[key];
          if (value === undefined || value === false) return null;
          const label = key === "inStockOnly" ? "In stock" : key === "minPrice" ? "From ₹" + value
            : key === "maxPrice" ? "Up to ₹" + value : String(value);
          return <button key={key} className="max-w-full break-words rounded-full bg-rose-50 px-3 py-2 text-rose-950"
            aria-label={"Remove " + label} onClick={() => setFilters({...filters, [key]: undefined, page: 1})}>
            {label} ×
          </button>;
        })}
        <button onClick={() => setFilters({sort: filters.sort})} className="py-2 text-rose-900 underline">Clear filters</button>
      </div>}

      <div className="grid grid-cols-1 gap-8 md:grid-cols-[220px_minmax(0,1fr)]">
        <aside className="hidden md:block">
          {panel}
        </aside>

        <div>
          <h2 className="sr-only">Product results</h2>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-stone-600">{total} {total === 1 ? "product" : "products"}</p>
            <SortDropdown value={filters.sort} onChange={(sort) => setFilters({ ...filters, sort, page: 1 })} />
          </div>

          <div className="mb-4 md:hidden">
            <details className="rounded-lg border border-stone-200 p-3">
              <summary className="cursor-pointer text-sm font-medium">Filters</summary>
              <div className="mt-3">
                {panel}
              </div>
            </details>
          </div>

          {loading && (previews.length ? (
            <div role="status" className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4">
              <span className="sr-only">Loading products…</span>
              {previews.map((link, i) => (
                <div key={i} className="overflow-hidden rounded-2xl border border-stone-200">
                  <img src={link.href} srcSet={link.imageSrcset} sizes={link.imageSizes} width={480} height={640}
                    alt="" fetchPriority="high" loading="eager" className="aspect-[3/4] w-full object-cover object-top" />
                  <div className="h-24" />
                </div>
              ))}
            </div>
          ) : <LoadingState label="Loading products…" />)}
          {error && <ErrorState message={error} onRetry={load} />}
          {!loading && !error && total === 0 && (
            <div className="rounded-2xl border border-dashed border-stone-300 px-6 py-12 text-center" role="status">
              <h2 className="font-serif text-2xl">{filtersActive || query ? "No matching products" : "Coming Soon"}</h2>
              <p className="my-3 text-sm">{filtersActive ? "Clear the filters to see more styles." : query ? "Try a shorter name, colour or SKU." : "Explore other styles while we prepare this range."}</p>
              <Link to="/sitemap" className="text-rose-900 underline">Browse categories and collections</Link>
            </div>
          )}
          {!loading && !error && total > 0 && <ProductGrid responsiveCards items={cards} eagerCount={2} />}

          {!loading && !error && totalPages > 1 && (
            <div className="mt-8 flex flex-wrap items-center justify-center gap-1">
              {pageLinks(totalPages, filters.page || 1).map((p) => (
                <button
                  key={p}
                  aria-label={`Page ${p}`}
                  aria-current={filters.page === p ? "page" : undefined}
                  onClick={() => { setFilters({ ...filters, page: p }); window.scrollTo(0, 0); }}
                  className={`h-9 w-9 rounded-full text-sm ${
                    (filters.page || 1) === p ? "bg-rose-900 text-white" : "border border-stone-300 text-stone-600"
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
