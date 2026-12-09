export type OrdersView = "board" | "list";

const STORAGE_KEY = "aaraah_admin_orders_view";

export function getOrdersView(view?: string | null): OrdersView {
  if (view === "board" || view === "list") return view;
  try {
    if (localStorage.getItem(STORAGE_KEY) === "list") return "list";
  } catch {
    // Board is the default when storage is unavailable.
  }
  return "board";
}

export function rememberOrdersView(view: OrdersView) {
  try {
    localStorage.setItem(STORAGE_KEY, view);
  } catch {
    // The selected view still works through the URL.
  }
}

export function adminOrdersHref(view: OrdersView, query = ""): string {
  const params = new URLSearchParams({ view });
  if (query) params.set("q", query);
  return `/admin/orders?${params}`;
}
