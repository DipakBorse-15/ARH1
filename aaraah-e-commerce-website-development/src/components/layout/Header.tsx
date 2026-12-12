import "./Header.css";
import { resolveHeaderLayout } from "@/lib/headerLayouts";
import { jewelleryCategory } from "@/lib/jewellery";
import { SearchSuggestions } from "@/components/product/SearchSuggestions";
import { useEffect, useId, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { siteConfig } from "@/config/site";
import { useSiteSettings } from "@/contexts/SiteSettingsContext";
import { useAuth } from "@/contexts/AuthContext";
import { useCart } from "@/contexts/CartContext";
import { useStoreNavigation } from "@/hooks/useNavCategories";
import { type MenuGroup, type ShopLink } from "@/lib/storeNavigation";
import { displayPhoto } from "@/lib/imgProxy";
import { SocialLinks } from "@/components/layout/SocialLinks";

const MENU_FONT = { fontFamily: '"Cinzel", Georgia, serif' };
const navStyle =
  "shop-tab flex min-h-11 items-center justify-center gap-1.5 text-[12px] font-medium uppercase tracking-[.045em] text-[#7a1730] hover:text-rose-950 focus-visible:outline-rose-900 min-[1400px]:text-[13px]";

function Links({ items, close }: { items: ShopLink[]; close: () => void }) {
  const { pathname, search } = useLocation();
  return (
    <ul className="shop-options grid grid-cols-2 gap-x-3">
      {items.map((link) => (
        <li key={link.to} className="min-w-0">
          {link.soon ? (
            <span className="flex min-h-11 flex-col justify-center px-2 py-1 text-sm text-stone-700">
              {link.name}
              <small className="text-rose-900">Coming Soon</small>
            </span>
          ) : (
            <Link
              to={link.to}
              onClick={close}
              aria-current={pathname + search === link.to ? "page" : undefined}
              className="flex min-h-11 items-center rounded-md px-2 py-2 text-sm text-stone-800 hover:bg-rose-50 hover:text-rose-950 aria-current:font-bold"
            >
              <span className="min-w-0 [overflow-wrap:anywhere]">{link.name}</span>
            </Link>
          )}
        </li>
      ))}
    </ul>
  );
}

export function Header() {
  const { nav, loading, failed, retry } = useStoreNavigation();
  const { settings } = useSiteSettings();
  const desktopLayout = resolveHeaderLayout(settings?.desktop_header_layout);
  const mobileLayout = resolveHeaderLayout(settings?.mobile_header_layout);
  const hideTimer = useRef<number | undefined>(undefined);
  const cancelHide = () => window.clearTimeout(hideTimer.current);
  const apparel = nav.menuCategories.filter((category) => !jewelleryCategory(category));
  const sarees = apparel.find(({ slug }) => slug === "sarees" || slug === "saree");
  const rest = apparel.filter((category) => category !== sarees);
  const featured = ["blouses", "kurties-kurta-sets", "lehengas"].flatMap((slug) => {
    const category = rest.find((item) => item.slug === slug || item.slug?.replace(/-(&|and)-/g, "-") === slug);
    return category ? [category] : [];
  });
  const other = rest.filter((category) => !featured.includes(category));
  const arrival = nav.collections.find(({ slug }) => slug === "new-arrival" || slug === "new-arrivals");
  const jewellery = nav.menuCategories.find(jewelleryCategory);
  const jewelLinks = jewellery && !nav.jewellery.length ? [jewellery] : nav.jewellery;
  const jewelleryMenu = { id: "jewellery", name: "Jewellery", links: jewelLinks };
  const arrivalsMenu = { id: "arrivals", name: "New Arrivals", links: arrival ? [arrival] : [] };
  const sareeMenu = {
    id: "sarees",
    name: "Sarees",
    links: sarees ? [{ ...sarees, name: "All Sarees", to: sarees.to + "/all" }] : [],
  };
  function menus(layout: string): MenuGroup[] {
    return (
      layout === "search-first"
        ? [{ id: "ethnic-wear", name: "Ethnic Wear", links: apparel }, jewelleryMenu]
        : [
            sareeMenu,
            ...(layout === "two-row"
              ? [
                  ...featured.map((category) => ({
                    id: "category-" + category.slug,
                    name: category.name,
                    links: [category],
                  })),
                  { id: "more", name: "More", links: other },
                ]
              : [{ id: "more", name: "More Ethnic Wear", links: rest }]),
            jewelleryMenu,
            arrivalsMenu,
          ]
    ).filter((group) => group.links.length);
  }
  const groups = menus(desktopLayout);
  const mobileGroups = menus(mobileLayout);
  const [mobileSection, setMobileSection] = useState("");
  const [open, setOpen] = useState("");
  const [search, setSearch] = useState("");
  const drawer = useRef<HTMLDialogElement>(null);
  const header = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const { user } = useAuth();
  const { itemCount } = useCart();
  const navigate = useNavigate();
  const { pathname, key } = useLocation();
  const selected = groups.find((g) => g.id === open);
  const mobile = open === "mobile";
  const hovered = useRef("");
  const close = () => {
    cancelHide();
    hovered.current = "";
    setOpen("");
  };
  useEffect(() => {
    setOpen("");
    setSearch("");
  }, [key, desktopLayout, mobileLayout]);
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
  const searchId = useId();
  const renderSearch = (placement: "inline" | "overlay" | "drawer") => (
    <form
      role="search"
      className={"header-search header-search-" + placement}
      onSubmit={(e) => {
        e.preventDefault();
        if (search.trim()) {
          navigate("/search?q=" + encodeURIComponent(search.trim()));
          close();
          setSearch("");
        }
      }}
    >
      <SearchSuggestions query={search} id={searchId + placement} />
      <input
        autoFocus={placement === "overlay"}
        type="search"
        list={searchId + placement}
        maxLength={80}
        autoComplete="off"
        aria-label="Search products"
        placeholder="Search sarees, jewellery or SKU"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        className="min-w-0 flex-1 rounded-full border border-stone-300 bg-white px-4 py-2 text-base"
      />
      <button type="submit" className="min-h-11 px-3 text-sm text-rose-900">
        Search
      </button>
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

  return (
    <header
      ref={header}
      data-desktop={desktopLayout}
      data-mobile={mobileLayout}
      className="store-header sticky top-0 z-40 border-b border-stone-200 bg-amber-50"
      onBlur={(e) => {
        if (!mobile && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) close();
      }}
    >
      <div className="header-layout mx-auto max-w-[1440px] px-3 sm:px-6">
        <button
          className="header-menu grid size-10 shrink-0 place-items-center min-[1120px]:hidden"
          aria-label="Open menu"
          aria-expanded={mobile}
          aria-controls="mobile-navigation"
          onClick={() => {
            setMobileSection("");
            setOpen("mobile");
          }}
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
        <Link to="/" className="header-brand flex h-[54px] min-w-0 items-center gap-2 md:h-[72px]">
          {settings?.logo_url ? (
            <img
              width={144}
              height={144}
              src={displayPhoto(settings.logo_url, /^\/(products|category)\//.test(pathname) ? 144 : 400)}
              alt={settings.site_name || siteConfig.name}
              className="h-[54px] w-auto max-w-full object-contain md:h-[72px]"
            />
          ) : (
            <span className="font-serif text-2xl font-bold tracking-wide text-rose-900">
              {settings?.site_name || siteConfig.name}
            </span>
          )}
        </Link>

        {renderSearch("inline")}
        <nav
          aria-label="Shop"
          className="desktop-shop"
          onPointerEnter={cancelHide}
          onPointerLeave={(event) => {
            if (event.pointerType === "mouse" && selected && !event.currentTarget.contains(document.activeElement)) {
              hideTimer.current = window.setTimeout(() => setOpen((prev) => (prev === open ? "" : prev)), 120);
            }
          }}
          onBlur={(event) => {
            if (selected && !event.currentTarget.contains(event.relatedTarget)) close();
          }}
        >
          {!groups.length && (
            <Link className={navStyle} to="/search">
              Shop all
            </Link>
          )}
          {groups.map((group) => {
            const expanded = open === group.id;
            return (
              <div key={group.id} className="shop-trigger">
                <button
                  type="button"
                  style={MENU_FONT}
                  className={navStyle}
                  aria-expanded={expanded}
                  aria-controls={"menu-" + group.id}
                  onPointerEnter={(event) => {
                    if (event.pointerType !== "mouse" || header.current?.querySelector("nav ul :focus")) return;
                    cancelHide();
                    trigger.current = event.currentTarget;
                    hovered.current = group.id;
                    setOpen(group.id);
                  }}
                  onClick={(event) => {
                    cancelHide();
                    trigger.current = event.currentTarget;
                    const fromHover = hovered.current === group.id && event.detail > 0;
                    hovered.current = "";
                    setOpen(expanded && !fromHover ? "" : group.id);
                  }}
                >
                  {group.name}
                </button>
                <div id={"menu-" + group.id} className="category-dropdown" inert={!expanded}>
                  <Links items={group.links} close={close} />
                </div>
              </div>
            );
          })}
        </nav>
        <div className="header-actions flex shrink-0 items-center sm:gap-1">
          <button
            aria-label="Search"
            aria-expanded={open === "search"}
            className="header-search-button grid size-10 place-items-center text-stone-700 hover:text-rose-900"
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
            to="/account/wishlist"
            aria-label="Wishlist"
            className="header-wishlist size-10 place-items-center text-stone-700 hover:text-rose-900"
          >
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              aria-hidden="true"
            >
              <path d="M12 21 4.4 13.4a5 5 0 0 1 7.6-6.5 5 5 0 0 1 7.6 6.5Z" />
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
        <nav className="mobile-shortcuts" aria-label="Category shortcuts">
          {mobileGroups.map((group) => (
            <button
              key={group.id}
              type="button"
              className="shop-tab min-h-11 text-xs font-medium text-rose-950"
              onClick={() => {
                setMobileSection(group.id);
                setOpen("mobile");
              }}
            >
              {group.name}
            </button>
          ))}
        </nav>
      </div>
      {open === "search" && (
        <div className="absolute inset-x-0 top-full border-t border-stone-200 bg-white p-4 shadow-lg">
          <div className="mx-auto max-w-2xl">{renderSearch("overlay")}</div>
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
              {renderSearch("drawer")}
              <Link className="my-2 block py-3 text-sm font-medium text-rose-900" to="/search" onClick={close}>
                Shop all products →
              </Link>
              {fallback}
              {mobileGroups.map((g) => (
                <details key={g.id} open={g.id === mobileSection} className="border-t border-rose-100 pb-1">
                  <summary className="cursor-pointer py-3 font-serif text-xl text-rose-950">{g.name}</summary>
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
