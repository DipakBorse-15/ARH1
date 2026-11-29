/** Every admin page. Used by the desktop sidebar and by the phone "More" page. */
export type AdminGroup = "main" | "store" | "tools" | "account";

export interface AdminLink {
  to: string;
  label: string;
  end?: boolean;
  /** Laptop sidebar group and icon (see AdminIcon). */
  group?: AdminGroup;
  icon?: string;
}

export const adminGroupLabels: Record<AdminGroup, string> = {
  main: "",
  store: "Storefront",
  tools: "Tools",
  account: "Account",
};

export const adminLinks: AdminLink[] = [
  { to: "/admin", label: "Dashboard", end: true, group: "main", icon: "dashboard" },
  { to: "/admin/orders", label: "Orders", group: "main", icon: "orders" },
  { to: "/admin/products", label: "Products", group: "main", icon: "products" },
  { to: "/admin/home-editor", label: "Home Page", group: "store", icon: "home" },
  { to: "/admin/categories", label: "Categories", group: "store", icon: "categories" },
  { to: "/admin/collections", label: "Collections", group: "store", icon: "collections" },
  { to: "/admin/coupons", label: "Coupons", group: "store", icon: "coupons" },
  { to: "/admin/reviews", label: "Reviews", group: "store", icon: "reviews" },
  { to: "/admin/import", label: "Import", group: "tools", icon: "import" },
  { to: "/admin/seo-check", label: "SEO Check", group: "tools", icon: "seo" },
  { to: "/admin/photo-optimizer", label: "Photo Optimizer", group: "tools", icon: "photo" },
  { to: "/admin/security", label: "Security (2-step)", group: "account", icon: "lock" },
];

/**
 * Pages listed on the phone "More" page (Orders and Products have their own tabs).
 * Import, SEO Check and Photo Optimizer are laptop work, so they are not offered on the phone.
 */
export const moreLinks: AdminLink[] = [
  { to: "/admin/dashboard", label: "Dashboard" },
  { to: "/admin/home-editor", label: "Home Page" },
  { to: "/admin/categories", label: "Categories" },
  { to: "/admin/collections", label: "Collections" },
  { to: "/admin/coupons", label: "Coupons" },
  { to: "/admin/reviews", label: "Reviews" },
  { to: "/admin/security", label: "Security (2-step)" },
];
