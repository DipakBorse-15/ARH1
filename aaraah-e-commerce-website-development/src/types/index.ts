// ---------------------------------------------------------------------------
// Core domain types shared across the AARAAH storefront + admin panel.
// These mirror the Supabase database schema in supabase/migrations.
// ---------------------------------------------------------------------------

export type UserRole = "customer" | "admin";

export interface Profile {
  id: string;
  user_id: string;
  full_name: string | null;
  email: string | null;
  mobile: string | null;
  role: UserRole;
  created_at: string;
  updated_at: string;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  image: string | null;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface Collection {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  image: string | null;
  /** Optional image used on phones (< 640px) instead of `image`. */
  mobile_image?: string | null;
  /** Earlier web addresses; they redirect to the current slug. */
  old_slugs?: string[] | null;
  /** Position on the website: 1 = first. Set from Admin → Collections (▲ ▼). */
  sort_order?: number;
  active: boolean;
  created_at: string;
  updated_at: string;
}

/** A collection shown on one category's page, with that category's own images and position. */
export interface CategoryCollection {
  id: string;
  category_id: string;
  collection_id: string;
  image: string | null;
  mobile_image: string | null;
  sort_order: number;
  collection?: Collection | null;
}

/** Extendable variant attribute set. Today: color. Tomorrow: size, fabric... */
export interface VariantAttributes {
  color?: string;
  color_hex?: string;
  size?: string;
  fabric?: string;
  pattern?: string;
  length?: string;
  [key: string]: string | undefined;
}

/** Parent "design" that groups color/size/etc. variants together. */
export interface Product {
  id: string;
  brand: string;
  parent_sku: string | null;
  name: string;
  slug: string;
  /** Earlier web addresses of this product; they redirect to the current slug. */
  old_slugs?: string[] | null;
  description: string | null;
  bullet_points: string[];
  category_id: string | null;
  collection_id: string | null;
  active: boolean;
  created_at: string;
  updated_at: string;
  category?: Category | null;
  collection?: Collection | null;
  variants?: ProductVariant[];
}

export interface ProductVariant {
  id: string;
  product_id: string;
  sku: string;
  color: string | null;
  color_hex: string | null;
  attributes: VariantAttributes;
  price: number;
  sale_price: number | null;
  stock_quantity: number;
  is_available: boolean;
  active: boolean;
  variant_info: string | null;
  bullet_points: string[];
  description: string | null;
  work_type: string | null;
  work_pattern: string | null;
  best_for: string | null;
  manufacturer: string | null;
  included_components: string | null;
  discount_percent: number | null;
  discount_amount: number | null;
  color_group: string | null;
  fabric_type: string | null;
  search_keywords: string | null;
  /** NULL = inherit the parent product's collection_id (see migration 0013). */
  collection_id: string | null;
  collection?: Collection | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
  images?: ProductImage[];
}

export interface ProductImage {
  id: string;
  variant_id: string;
  storage_path: string;
  url: string;
  /** Small copy (~640 px) for cards/swatches/cart. Null = not made yet, fall back to `url`. */
  thumb_url?: string | null;
  thumb_path?: string | null;
  alt_text: string | null;
  sort_order: number;
  created_at: string;
}

/** Convenience shape used across the storefront UI. */
export interface ProductWithVariants extends Product {
  variants: ProductVariant[];
}

export interface Address {
  id: string;
  user_id: string;
  full_name: string;
  mobile: string;
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  pincode: string;
  is_default: boolean;
  created_at: string;
  updated_at: string;
}

export interface CartItem {
  id: string;
  user_id: string;
  variant_id: string;
  quantity: number;
  created_at: string;
  updated_at: string;
  variant?: ProductVariant & { product?: Product };
}

export type OrderStatus =
  | "pending"
  | "confirmed"
  | "processing"
  | "shipped"
  | "delivered"
  | "cancelled";

export type PaymentStatus = "pending" | "paid" | "failed" | "refunded";

export interface OrderItem {
  id: string;
  order_id: string;
  variant_id: string | null;
  product_name: string;
  brand: string;
  color: string | null;
  sku: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  image_url: string | null;
}

export interface Order {
  id: string;
  order_number: string;
  user_id: string;
  full_name: string;
  mobile: string;
  email: string;
  address_line1: string;
  address_line2: string | null;
  city: string;
  state: string;
  pincode: string;
  payment_method: string;
  payment_status: PaymentStatus;
  status: OrderStatus;
  subtotal: number;
  shipping_fee: number;
  total: number;
  /** UTR / transaction number the customer typed after paying by UPI. */
  payment_reference?: string | null;
  payment_reference_at?: string | null;
  /** Razorpay online payment: the Razorpay order made at checkout and, once paid, the payment id (needed to refund in the Razorpay dashboard). */
  razorpay_order_id?: string | null;
  razorpay_payment_id?: string | null;
  paid_at?: string | null;
  /** "Buy Now" order (not from the cart). */
  buy_now?: boolean;
  /** Coupon applied at checkout and the amount it took off (already included in `total`). */
  coupon_code?: string | null;
  discount_amount?: number | null;
  courier_name?: string | null;
  tracking_number?: string | null;
  tracking_url?: string | null;
  shipped_at?: string | null;
  created_at: string;
  updated_at: string;
  items?: OrderItem[];
}

export interface DashboardStats {
  totalProducts: number;
  activeProducts: number;
  totalVariants: number;
  activeVariants: number;
  totalOrders: number;
  pendingOrders: number;
  deliveredOrders: number;
  totalCustomers: number;
  lowStockVariants: number;
  totalSales: number;
}

export interface HeroSlide {
  id: string;
  title: string;
  subtitle: string | null;
  image: string;
  /** Optional banner used on phones (< 640px) instead of `image`. */
  mobile_image?: string | null;
  cta_text: string | null;
  cta_link: string | null;
  /** null = Home page banner; otherwise shown only on that category's page. */
  category_id?: string | null;
  active: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface SiteSettings {
  desktop_header_layout?: import("@/lib/headerLayouts").HeaderLayout;
  mobile_header_layout?: import("@/lib/headerLayouts").HeaderLayout;
  id: true;
  logo_url: string | null;
  site_name: string;
  tagline: string | null;
  announcement_text: string | null;
  announcement_link: string | null;
  announcement_active: boolean;
  announcement2_text: string | null;
  announcement2_link: string | null;
  announcement2_active: boolean;
  font_family: string;
  /** Public social profile links (footer icons). Empty/null = icon hidden. */
  instagram_url?: string | null;
  facebook_url?: string | null;
  /** Photo shown when the home page link is shared (WhatsApp, Facebook, ...). Empty = logo. */
  og_image_url?: string | null;
  /** Seconds each uploaded hero banner stays before the next one (default banner is fixed 5 s). */
  hero_slide_seconds?: number;
  /** Set when the admin resets orders; "Total Customers" only counts sign-ups after this time. */
  stats_reset_at?: string | null;
  updated_at: string;
}
