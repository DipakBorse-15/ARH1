import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useStoreNavigation } from "@/hooks/useNavCategories";
import { displayPhoto } from "@/lib/imgProxy";
import type { ShopLink } from "@/lib/storeNavigation";

function CategoryTile({ item }: { item: ShopLink }) {
  const [failed, setFailed] = useState(false);
  const tile = (
    <>
      <span className="mx-auto grid size-20 place-items-center overflow-hidden rounded-full border border-amber-800/35 bg-amber-100 p-1 sm:size-28">
        {item.image && !failed ? (
          <img
            loading="lazy"
            decoding="async"
            fetchPriority="low"
            src={displayPhoto(item.image, 320)}
            alt=""
            width="112"
            height="112"
            onError={() => setFailed(true)}
            className="size-full rounded-full object-cover object-top motion-safe:transition-transform group-hover:scale-105"
          />
        ) : (
          <span className="font-serif text-3xl text-rose-900">{item.name.slice(0, 1)}</span>
        )}
      </span>
      <span className="mt-2 block leading-5 [overflow-wrap:anywhere] group-hover:underline">{item.name}</span>
      {item.soon && <span className="block text-[10px] uppercase tracking-widest text-rose-900">Coming Soon</span>}
    </>
  );
  const style = "w-[96px] shrink-0 snap-start text-center text-sm font-medium text-rose-950 sm:w-[126px] xl:w-[144px]";
  return item.soon ? (
    <div className={style}>{tile}</div>
  ) : (
    <Link className={"group " + style} to={item.to}>
      {tile}
    </Link>
  );
}

export function ShopCategories() {
  const { nav, failed, loading, retry } = useStoreNavigation();
  const rail = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  useEffect(() => {
    const el = rail.current;
    if (!el) return;
    const update = () => {
      const left = el.scrollLeft > 1,
        right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setEdges((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    el.addEventListener("scroll", update);
    return () => {
      observer.disconnect();
      el.removeEventListener("scroll", update);
    };
  }, [nav]);
  function move(direction: number) {
    const el = rail.current;
    if (el)
      el.scrollBy({
        left: direction * el.clientWidth * 0.8,
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
      });
  }
  return (
    <section aria-labelledby="category-heading" className="mx-auto max-w-7xl px-4 pt-7 sm:px-6 sm:pt-10">
      <div className="mb-4 flex min-h-10 items-center justify-between gap-2 border-b border-amber-900/20 pb-3">
        <h2 id="category-heading" className="font-serif text-2xl text-rose-950 sm:text-3xl">
          Shop by Category
        </h2>
        <div className="flex items-center gap-1">
          <Link className="mr-2 hidden text-sm text-rose-900 underline underline-offset-4 sm:block" to="/search">
            All products
          </Link>
          {(edges.left || edges.right) &&
            ([-1, 1] as const).map((dir) => (
              <button
                key={dir}
                className="size-10 rounded-full border border-rose-900/30 text-xl text-rose-950 disabled:opacity-30"
                aria-label={dir < 0 ? "Previous categories" : "More categories"}
                disabled={dir < 0 ? !edges.left : !edges.right}
                onClick={() => move(dir)}
              >
                {dir < 0 ? "←" : "→"}
              </button>
            ))}
        </div>
      </div>
      <div
        ref={rail}
        className="flex min-h-[142px] snap-x snap-mandatory [justify-content:safe_center] gap-3 overflow-x-auto overscroll-x-contain px-1 py-1 sm:min-h-[176px] sm:gap-5 [scrollbar-width:thin]"
      >
        {loading ? (
          Array.from({ length: 6 }, (_, i) => (
            <div key={i} aria-hidden className="mx-auto size-20 shrink-0 rounded-full bg-amber-100 sm:size-28" />
          ))
        ) : nav.menuCategories.length === 1 && !nav.menuCategories[0].soon ? (
          <div className="mx-auto flex items-center justify-center gap-3 sm:gap-8">
            <CategoryTile item={nav.menuCategories[0]} />
            <Link
              className="max-w-[50%] rounded-full border border-rose-900/30 px-4 py-3 text-center text-sm text-rose-950 [overflow-wrap:anywhere] hover:bg-rose-900 hover:text-white"
              to={nav.menuCategories[0].to + "/all"}
            >
              View all {nav.menuCategories[0].name} →
            </Link>
          </div>
        ) : nav.menuCategories.length ? (
          nav.menuCategories.map((item) => <CategoryTile key={item.to + item.image} item={item} />)
        ) : failed ? (
          <button className="m-auto underline" onClick={retry}>
            Reload categories
          </button>
        ) : (
          <p className="m-auto text-stone-600">New styles are coming soon.</p>
        )}
      </div>
    </section>
  );
}

export function ShopEdits() {
  const { nav } = useStoreNavigation();
  const sections = [
    { id: "collections", title: "Shop by Collection", items: nav.collections },
    { id: "occasion", title: "Shop by Occasion", items: nav.occasions },
    { id: "fabric", title: "Shop by Fabric", items: nav.fabrics },
  ].filter((group) => group.items.length);
  if (!sections.length) return null;
  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4 px-4 py-6 sm:px-6 md:flex-row">
      {sections.map(({ id, title, items }) => (
        <section key={id} className="min-w-0 flex-1 rounded-2xl border border-amber-900/15 bg-white/65 p-5 sm:p-7">
          <h2 className="mb-4 font-serif text-2xl text-rose-950">{title}</h2>
          <div className="flex flex-wrap gap-2">
            {items.slice(0, 6).map((item) => (
              <Link
                key={item.to}
                to={item.to}
                className="max-w-full rounded-full border border-rose-900/20 px-4 py-2.5 text-sm text-rose-950 [overflow-wrap:anywhere] hover:bg-rose-900 hover:text-white"
              >
                {item.name}
              </Link>
            ))}
            {items.length > 6 && (
              <Link className="px-3 py-2.5 text-sm text-rose-900 underline" to={"/sitemap#" + id}>
                View all
              </Link>
            )}
          </div>
        </section>
      ))}
    </div>
  );
}
