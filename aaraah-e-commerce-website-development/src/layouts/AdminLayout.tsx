import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { adminOrdersHref, getOrdersView } from "@/lib/adminOrdersView";
import { useAdminPwa } from "@/lib/adminPwa";
import { adminGroupLabels, adminLinks, type AdminGroup } from "@/layouts/adminLinks";
import { AdminIcon } from "@/layouts/AdminIcon";
import { useIsMobile } from "@/lib/useIsMobile";
import { useOrdersToConfirm } from "@/lib/useOrdersToConfirm";

function pageTitle(pathname: string): string {
  if (/^\/admin\/orders\/.+/.test(pathname)) return "Order";
  if (pathname === "/admin/orders") return "Orders";
  if (pathname === "/admin/more") return "More";
  if (/^\/admin\/products\/(new)$/.test(pathname)) return "New listing";
  if (/^\/admin\/products\/.+/.test(pathname)) return "Edit product";
  if (pathname === "/admin/dashboard" || pathname === "/admin") return "Dashboard";
  const hit = adminLinks.find((l) => !l.end && (pathname === l.to || pathname.startsWith(`${l.to}/`)));
  return hit?.label ?? "Admin";
}

// Small line icons for the bottom tab bar.
function Icon({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}
const OrdersIcon = () => (
  <Icon>
    <path d="M6 3h12a1 1 0 0 1 1 1v16l-3-2-3 2-3-2-3 2V4a1 1 0 0 1 1-1z" />
    <path d="M9 8h6M9 12h6" />
  </Icon>
);
const ProductsIcon = () => (
  <Icon>
    <path d="M3 12l9-9h8a1 1 0 0 1 1 1v8l-9 9-9-9z" />
    <circle cx="16" cy="8" r="1.3" />
  </Icon>
);
const MoreIcon = () => (
  <Icon>
    <circle cx="5" cy="12" r="1.4" />
    <circle cx="12" cy="12" r="1.4" />
    <circle cx="19" cy="12" r="1.4" />
  </Icon>
);

const SIDEBAR_KEY = "aaraah_admin_sidebar_collapsed";
const GROUP_ORDER: AdminGroup[] = ["main", "store", "tools", "account"];

export function AdminLayout() {
  const { profile, user, signOut } = useAuth();
  const { pathname, search } = useLocation();
  const orderParams = new URLSearchParams(search);
  const orderQuery = pathname === "/admin/orders" ? (orderParams.get("q") || "") : "";
  const ordersView = getOrdersView(pathname === "/admin/orders" ? orderParams.get("view") : null);
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchText, setSearchText] = useState(orderQuery);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(SIDEBAR_KEY) === "1";
    } catch {
      return false;
    }
  });
  const toConfirm = useOrdersToConfirm(!isMobile, pathname);

  function toggleSidebar() {
    setCollapsed((c) => {
      try {
        localStorage.setItem(SIDEBAR_KEY, c ? "0" : "1");
      } catch {
        /* storage blocked: the choice just is not remembered */
      }
      return !c;
    });
  }

  useLayoutEffect(() => {
    setSearchText(orderQuery);
  }, [pathname, orderQuery]);

  useEffect(() => {
    const query = searchText.trim();
    if (pathname !== "/admin/orders" || query === orderQuery) return;
    searchTimer.current = setTimeout(() => {
      navigate(adminOrdersHref(ordersView, query), { replace: true });
    }, 250);
    return () => clearTimeout(searchTimer.current);
  }, [navigate, orderQuery, ordersView, pathname, searchText]);

  function submitSearch(e: React.FormEvent) {
    e.preventDefault();
    clearTimeout(searchTimer.current);
    const query = searchText.trim();
    if (pathname !== "/admin/orders" || query !== orderQuery) {
      navigate(adminOrdersHref(ordersView, query), { replace: pathname === "/admin/orders" });
    }
  }
  useAdminPwa();

  // Lets the toast messages sit above the phone's bottom tab bar (see index.css).
  useEffect(() => {
    document.body.classList.add("admin-shell");
    return () => document.body.classList.remove("admin-shell");
  }, []);

  // Close the account menu whenever the page changes.
  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  const email = profile?.email || user?.email || "";
  const tab = pathname.startsWith("/admin/orders") ? "orders" : pathname.startsWith("/admin/products") ? "products" : "more";

  function handleSignOut() {
    setMenuOpen(false);
    if (confirm("Sign out karna hai?")) void signOut();
  }

  const tabClass = (active: boolean) =>
    `flex flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition ${
      active ? "text-rose-900" : "text-stone-500"
    }`;

  return (
    <div className="flex min-h-screen bg-stone-100">
      {/* ---------- Laptop sidebar ---------- */}
      <aside
        className={`sticky top-0 hidden h-screen shrink-0 flex-col border-r border-stone-200 bg-white py-4 transition-[width] md:flex ${
          collapsed ? "w-[72px] px-2" : "w-60 px-3"
        }`}
      >
        <div className={`mb-4 flex items-center ${collapsed ? "justify-center" : "justify-between px-2"}`}>
          {!collapsed && <p className="font-serif text-xl font-bold text-rose-900">AARAAH</p>}
          <button
            type="button"
            onClick={toggleSidebar}
            aria-label={collapsed ? "Sidebar kholo" : "Sidebar chhota karo"}
            title={collapsed ? "Sidebar kholo" : "Sidebar chhota karo"}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-stone-500 hover:bg-stone-100"
          >
            <AdminIcon name="menu" />
          </button>
        </div>
        <nav className="flex flex-1 flex-col gap-0.5 overflow-y-auto">
          {GROUP_ORDER.map((g) => {
            const items = adminLinks.filter((l) => l.group === g);
            if (!items.length) return null;
            return (
              <div key={g} className="mb-2">
                {adminGroupLabels[g] &&
                  (collapsed ? <div className="mx-3 my-2 border-t border-stone-200" /> : <p className="px-3 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wider text-stone-400">{adminGroupLabels[g]}</p>)}
                {items.map((l) => (
                  <NavLink
                    key={l.to}
                    to={l.to}
                    end={l.end}
                    title={collapsed ? l.label : undefined}
                    className={({ isActive }) =>
                      `relative flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition ${collapsed ? "justify-center" : ""} ${
                        isActive ? "bg-rose-900 text-white" : "text-stone-600 hover:bg-stone-100"
                      }`
                    }
                  >
                    <AdminIcon name={l.icon || "dashboard"} />
                    {!collapsed && <span className="truncate">{l.label}</span>}
                    {l.to === "/admin/orders" && toConfirm > 0 && (
                      <span
                        className={`rounded-full bg-amber-500 px-1.5 text-[11px] font-bold leading-5 text-white ${
                          collapsed ? "absolute right-1 top-0.5" : "ml-auto"
                        }`}
                        title={`${toConfirm} order confirm karne baaki`}
                      >
                        {toConfirm}
                      </span>
                    )}
                  </NavLink>
                ))}
              </div>
            );
          })}
        </nav>
      </aside>

      <div className="min-w-0 flex-1 overflow-x-hidden">
        {/* ---------- Laptop top bar: search, new listing, account ---------- */}
        <div className="sticky top-0 z-30 hidden h-14 items-center gap-3 border-b border-stone-200 bg-white px-8 md:flex">
          <form onSubmit={submitSearch} className="relative max-w-xl flex-1">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-stone-400">
              <AdminIcon name="search" size={16} />
            </span>
            <input
              type="search"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Search orders (number, name, mobile)"
              aria-label="Search orders"
              className="w-full rounded-lg border border-stone-300 bg-stone-50 py-2 pl-9 pr-3 text-sm focus:border-rose-900 focus:bg-white focus:outline-none"
            />
          </form>
          <Link to="/admin/products/new" className="ml-auto flex items-center gap-1.5 rounded-lg bg-rose-900 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-800">
            <AdminIcon name="plus" size={16} />
            New listing
          </Link>
          <div className="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((o) => !o)}
              aria-label="Account menu"
              aria-expanded={menuOpen}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-rose-900 text-sm font-bold uppercase text-white"
            >
              {(email[0] || "A").toUpperCase()}
            </button>
            {menuOpen && (
              <>
                <button type="button" aria-label="Close menu" onClick={() => setMenuOpen(false)} className="fixed inset-0 z-40 cursor-default" />
                <div className="absolute right-0 top-11 z-50 w-64 rounded-2xl bg-white p-3 text-stone-800 shadow-xl ring-1 ring-black/10">
                  <p className="truncate px-1 text-xs text-stone-500">Signed in as</p>
                  <p className="mb-3 truncate px-1 text-sm font-medium">{email}</p>
                  <button type="button" onClick={handleSignOut} className="w-full rounded-full bg-rose-900 py-2.5 text-sm font-semibold text-white hover:bg-rose-800">
                    Sign out
                  </button>
                </div>
              </>
            )}
          </div>
        </div>

        {/* ---------- Phone top bar ---------- */}
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 bg-[#7a1730] px-4 text-white md:hidden">
          <img src="/pwa-admin-192.png" alt="" width={32} height={32} className="h-8 w-8 rounded-lg bg-white" />
          <h1 className="min-w-0 flex-1 truncate text-base font-semibold">{pageTitle(pathname)}</h1>
          <button
            type="button"
            onClick={() => setMenuOpen((o) => !o)}
            aria-label="Account menu"
            aria-expanded={menuOpen}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-white/15 text-sm font-bold uppercase"
          >
            {(email[0] || "A").toUpperCase()}
          </button>
          {menuOpen && (
            <>
              <button type="button" aria-label="Close menu" onClick={() => setMenuOpen(false)} className="fixed inset-0 z-40 cursor-default" />
              <div className="absolute right-3 top-[3.25rem] z-50 w-64 rounded-2xl bg-white p-3 text-stone-800 shadow-xl ring-1 ring-black/10">
                <p className="truncate px-1 text-xs text-stone-500">Signed in as</p>
                <p className="mb-3 truncate px-1 text-sm font-medium">{email}</p>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="w-full rounded-full bg-rose-900 py-3 text-sm font-semibold text-white active:bg-rose-800"
                >
                  Sign out
                </button>
              </div>
            </>
          )}
        </header>

        {/* ---------- Page ---------- */}
        <div className="p-4 pb-28 md:p-8">
          <Outlet />
        </div>
      </div>

      {/* ---------- Phone bottom tab bar ---------- */}
      <nav
        aria-label="Admin"
        className="fixed inset-x-0 bottom-0 z-30 flex h-16 border-t border-stone-200 bg-white pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        <NavLink to="/admin/orders" className={tabClass(tab === "orders")}>
          <OrdersIcon />
          Orders
        </NavLink>
        <NavLink to="/admin/products" className={tabClass(tab === "products")}>
          <ProductsIcon />
          Products
        </NavLink>
        <NavLink to="/admin/more" className={tabClass(tab === "more")}>
          <MoreIcon />
          More
        </NavLink>
      </nav>
    </div>
  );
}
