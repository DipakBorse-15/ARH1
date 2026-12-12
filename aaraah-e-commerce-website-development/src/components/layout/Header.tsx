import { SearchSuggestions } from "@/components/product/SearchSuggestions";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { siteConfig } from "@/config/site";
import { useSiteSettings } from "@/contexts/SiteSettingsContext";
import { useAuth } from "@/contexts/AuthContext";
import { useCart } from "@/contexts/CartContext";
import { useStoreNavigation } from "@/hooks/useNavCategories";
import { menuGroups, type ShopLink } from "@/lib/storeNavigation";
import { displayPhoto } from "@/lib/imgProxy";
import { SocialLinks } from "@/components/layout/SocialLinks";

const MENU_FONT = { fontFamily: '"Cinzel", Georgia, serif' };
const navStyle =
  "flex min-h-11 items-center justify-center gap-1.5 rounded-sm px-2 text-[12px] font-medium uppercase tracking-[.045em] text-[#7a1730] hover:bg-[#7a1730] hover:text-white focus-visible:bg-[#7a1730] focus-visible:text-white aria-expanded:bg-[#7a1730] aria-expanded:text-white xl:px-3 xl:text-[13px]";

function Links({ items, close }: { items: ShopLink[]; close: () => void }) {
  const { pathname, search } = useLocation();
  return (
    <ul className="grid grid-cols-2 gap-x-3 md:grid-cols-3">
      {items.map((link) => (
        <li key={link.to} className="min-w-0">
          <Link
            to={link.to}
            onClick={close}
            aria-current={pathname + search === link.to ? "page" : undefined}
            className="flex min-h-11 items-center rounded-md px-2 py-2 text-sm text-stone-800 hover:bg-rose-50 hover:text-rose-950 aria-current:font-bold"
          >
            <span className="min-w-0 [overflow-wrap:anywhere]">{link.name}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function Header() {
  const { nav, loading, failed, retry } = useStoreNavigation();
  const groups = menuGroups(nav);
  const [open, setOpen] = useState("");
  const [search, setSearch] = useState("");
  const drawer = useRef<HTMLDialogElement>(null);
  const header = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const { user } = useAuth();
  const { itemCount } = useCart();
  const { settings } = useSiteSettings();
  const navigate = useNavigate();
  const { pathname, key } = useLocation();
  const selected = groups.find((g) => g.id === open);
  const mobile = open === "mobile";
  const hovered = useRef("");
  const close = () => {
    hovered.current = "";
    setOpen("");
  };
  useEffect(() => {
    setOpen("");
    setSearch("");
  }, [key]);
  useEffect(() => {
    if (!mobile) return;
    const panel = drawer.current!;
    const overflow = document.body.style.overflow;
    panel.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      panel.close();
      document.body.style.overflow = overflow;
    };
  }, [mobile]);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (!header.current?.contains(event.target as Node)) setOpen("");
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || open === "mobile") return;
      event.preventDefault();
      setOpen("");
      trigger.current?.focus();
    };
    document.addEventListener("keydown", escape);
    const media = window.matchMedia("(min-width: 1120px)");
    const reset = () => setOpen("");
    media.addEventListener("change", reset);
    document.addEventListener("pointerdown", dismiss);
    return () => {
      document.removeEventListener("keydown", escape);
      media.removeEventListener("change", reset);
      document.removeEventListener("pointerdown", dismiss);
    };
  }, [open]);
  const form = (
    <form
      role="search"
      className="flex min-w-0 gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (search.trim()) {
          navigate("/search?q=" + encodeURIComponent(search.trim()));
          close();
          setSearch("");
        }
      }}
    >
      <SearchSuggestions query={search} />
      <input
        autoFocus={!mobile}
        type="search"
        list="catalogue-suggestions"
        maxLength={80}
        autoComplete="off"
        aria-label="Search products"
        placeholder="Search products or SKU"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        className="min-w-0 flex-1 rounded-full border border-stone-300 bg-white px-4 py-2 text-base"
      />
      <button className="min-h-11 rounded-full bg-rose-900 px-4 text-sm text-white">Search</button>
    </form>
  );
  const fallback = failed ? (
    <button className="p-2 text-sm underline" onClick={retry}>
      Reload categories
    </button>
  ) : loading ? (
    <span role="status" className="text-sm">
      Loading categories…
    </span>
  ) : null;
  const sarees = nav.categories.find((c) => c.slug === "sarees" || c.slug === "saree");
  return (
    <header
      ref={header}
      className="sticky top-0 z-40 border-b border-stone-200 bg-amber-50"
      onBlur={(e) => {
        if (!mobile && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) close();
      }}
    >
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-1 px-3 py-1.5 sm:gap-3 sm:px-6 md:py-0.5">
        <button
          className="grid size-10 shrink-0 place-items-center min-[1120px]:hidden"
          aria-label="Open menu"
          aria-expanded={mobile}
          aria-controls="mobile-navigation"
          onClick={() => setOpen("mobile")}
        >
          <svg
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <path d="M3 6h18M3 12h18M3 18h18" strokeLinecap="round" />
          </svg>
        </button>
        <Link to="/" className="flex h-[54px] shrink-0 items-center gap-2 md:h-[72px]">
          {settings?.logo_url ? (
            <img
              width={144}
              height={144}
              src={displayPhoto(settings.logo_url, /^\/(products|category)\//.test(pathname) ? 144 : 400)}
              alt={settings.site_name || siteConfig.name}
              className="h-[54px] w-auto object-contain md:h-[72px]"
            />
          ) : (
            <span className="font-serif text-2xl font-bold tracking-wide text-rose-900">
              {settings?.site_name || siteConfig.name}
            </span>
          )}
        </Link>

        <nav
          aria-label="Shop"
          className="hidden min-w-0 flex-1 self-stretch items-center justify-center min-[1120px]:flex"
          onPointerLeave={(e) => {
            if (e.pointerType === "mouse" && selected && !e.currentTarget.contains(document.activeElement)) close();
          }}
          onBlur={(e) => {
            if (selected && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) close();
          }}
        >
          {sarees && (
            <Link
              style={MENU_FONT}
              className={navStyle}
              to={sarees.to}
              onPointerEnter={() => {
                if (selected) close();
              }}
            >
              Sarees
            </Link>
          )}
          {!groups.length && (
            <Link style={MENU_FONT} className={navStyle} to="/search">
              Shop all
            </Link>
          )}
          {groups.map((g) => (
            <div key={g.id} className="flex items-center self-stretch">
              <button
                type="button"
                style={MENU_FONT}
                className={navStyle}
                aria-expanded={open === g.id}
                aria-controls={open === g.id ? "menu-" + g.id : undefined}
                onPointerEnter={(e) => {
                  if (e.pointerType === "mouse" && !header.current?.querySelector("nav ul :focus")) {
                    trigger.current = e.currentTarget;
                    hovered.current = g.id;
                    setOpen(g.id);
                  }
                }}
                onClick={(e) => {
                  trigger.current = e.currentTarget;
                  const openedByHover = hovered.current === g.id && e.detail > 0;
                  hovered.current = "";
                  setOpen(open === g.id && !openedByHover ? "" : g.id);
                }}
              >
                {g.name}
                <svg
                  aria-hidden="true"
                  width="10"
                  height="6"
                  viewBox="0 0 10 6"
                  className={open === g.id ? "rotate-180" : ""}
                >
                  <path d="m1 1 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.4" />
                </svg>
              </button>
              {open === g.id && (
                <div
                  id={"menu-" + g.id}
                  className="absolute inset-x-0 top-[calc(100%-1px)] border-t border-amber-900/10 bg-white shadow-lg"
                >
                  <div className="mx-auto max-h-[65dvh] max-w-4xl overflow-y-auto overscroll-contain px-6 py-5">
                    <div className="mb-3 flex items-center justify-between border-b border-rose-100 pb-3">
                      <p className="font-serif text-2xl text-rose-950">{g.name}</p>
                      <Link to={"/sitemap#" + g.id} onClick={close} className="text-sm text-rose-900 underline">
                        Explore all
                      </Link>
                    </div>
                    <Links items={g.links} close={close} />
                  </div>
                </div>
              )}
            </div>
          ))}
        </nav>
        <div className="ml-auto flex shrink-0 items-center sm:gap-1 min-[1120px]:ml-0">
          <button
            aria-label="Search"
            aria-expanded={open === "search"}
            className="grid size-10 place-items-center text-stone-700 hover:text-rose-900"
            onClick={(e) => {
              trigger.current = e.currentTarget;
              setOpen(open === "search" ? "" : "search");
            }}
          >
            <svg
              width="21"
              height="21"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="M20 20l-4-4" />
            </svg>
          </button>
          <Link
            to={user ? "/account" : "/login"}
            aria-label="Account"
            className="grid size-10 place-items-center text-stone-700 hover:text-rose-900"
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <circle cx="12" cy="8" r="4" />
              <path d="M4 20c0-4 3.6-7 8-7s8 3 8 7" />
            </svg>
          </Link>
          <Link
            to="/cart"
            aria-label="Cart"
            className="relative grid size-10 place-items-center text-stone-700 hover:text-rose-900"
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M6 6h15l-1.5 9h-12z" />
              <path d="M6 6 5 3H2" />
              <circle cx="9" cy="20" r="1.4" />
              <circle cx="18" cy="20" r="1.4" />
            </svg>
            {itemCount > 0 && (
              <span className="absolute right-0 top-0 flex h-4.5 w-4.5 items-center justify-center rounded-full bg-rose-900 text-[10px] font-bold text-white">
                {itemCount}
              </span>
            )}
          </Link>
        </div>
      </div>
      {open === "search" && (
        <div className="absolute inset-x-0 top-full border-t border-stone-200 bg-white p-4 shadow-lg">
          <div className="mx-auto max-w-2xl">{form}</div>
        </div>
      )}
      <dialog
        id="mobile-navigation"
        ref={drawer}
        aria-label="Shopping menu"
        className="fixed inset-y-0 left-0 m-0 h-dvh max-h-dvh w-[min(92vw,430px)] max-w-none overflow-y-auto overscroll-contain bg-white p-0 text-stone-900 backdrop:bg-stone-950/40"
        onCancel={close}
        onClick={(e) => {
          if (e.target === e.currentTarget && e.clientX > e.currentTarget.getBoundingClientRect().right) close();
        }}
      >
        {mobile && (
          <>
            <div className="sticky top-0 z-10 flex items-center justify-between bg-amber-50 px-4 py-2">
              <Link to="/" onClick={close} className="font-serif text-xl text-rose-950">
                Home
              </Link>
              <button onClick={close} aria-label="Close menu" className="size-11 text-3xl">
                ×
              </button>
            </div>
            <nav aria-label="Mobile shopping" className="px-4 pb-10 pt-4">
              {form}
              <Link className="my-2 block py-3 text-sm font-medium text-rose-900" to="/search" onClick={close}>
                Shop all products →
              </Link>
              {fallback}
              {groups.map((g) => (
                <details key={g.id} open={g.id === "categories"} className="border-t border-rose-100 pb-1">
                  <summary className="cursor-pointer py-3 font-serif text-xl text-rose-950">
                    {g.id === "fabric" ? "Shop by fabric" : g.id === "occasion" ? "Shop by occasion" : g.name}
                  </summary>
                  <Links items={g.links} close={close} />
                </details>
              ))}
              <div className="mt-3 border-t border-stone-200 py-3">
                <Links
                  close={close}
                  items={[
                    { name: "Wishlist", to: "/account/wishlist" },
                    { name: "Track order", to: "/track-order" },
                    { name: "Contact us", to: "/contact" },
                    { name: "Sitemap", to: "/sitemap" },
                  ]}
                />
              </div>
              <SocialLinks label="Follow us" className="mt-2 border-t pt-4" />
            </nav>
          </>
        )}
      </dialog>
    </header>
  );
}
