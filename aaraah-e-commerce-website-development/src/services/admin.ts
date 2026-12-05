import { supabase } from "@/lib/supabase";
import type { DashboardStats } from "@/types";
import { LOW_STOCK_BELOW } from "@/lib/variantEdit";

async function readOrderPages<T extends { id: string }>(fetchPage: (after: string | null) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const rows: T[] = [];
  let after: string | null = null;
  while (true) {
    const { data, error } = await fetchPage(after);
    if (error) throw error;
    if (!data?.length) return rows;
    const next = data[data.length - 1].id;
    if (!next || next === after) throw new Error("Could not paginate dashboard orders.");
    rows.push(...data);
    after = next;
  }
}

export async function fetchDashboardStats(): Promise<DashboardStats> {
  // After "Reset orders" the customer count starts again from that moment.
  const { data: settingsRow, error: settingsError } = await supabase.from("site_settings").select("stats_reset_at").eq("id", true).maybeSingle();
  if (settingsError) throw settingsError;
  const resetAt = (settingsRow as { stats_reset_at?: string | null } | null)?.stats_reset_at ?? null;
  let customersQuery = supabase.from("profiles").select("id", { count: "exact", head: true }).eq("role", "customer");
  if (resetAt) customersQuery = customersQuery.gt("created_at", resetAt);

  const results = await Promise.all([
    supabase.from("products").select("id", { count: "exact", head: true }),
    supabase.from("products").select("id", { count: "exact", head: true }).eq("active", true),
    supabase.from("product_variants").select("id", { count: "exact", head: true }),
    supabase.from("product_variants").select("id", { count: "exact", head: true }).eq("active", true),
    supabase.from("orders").select("id", { count: "exact", head: true }),
    supabase.from("orders").select("id", { count: "exact", head: true }).eq("status", "pending"),
    supabase.from("orders").select("id", { count: "exact", head: true }).eq("status", "delivered"),
    customersQuery,
    supabase.from("product_variants").select("id", { count: "exact", head: true }).lt("stock_quantity", LOW_STOCK_BELOW).eq("active", true),
  ]);
  for (const result of results) {
    if (result.error) throw result.error;
    if (result.count == null) throw new Error("Dashboard count unavailable.");
  }
  const [totalProducts, activeProducts, totalVariants, activeVariants, totalOrders, pendingOrders, deliveredOrders, totalCustomers, lowStockVariants] = results.map((r) => r.count ?? 0);
  const paidOrders = await readOrderPages<{ id: string; total: number }>((after) => {
    let query = supabase.from("orders").select("id,total").eq("payment_status", "paid").neq("status", "cancelled").order("id").limit(500);
    if (after) query = query.gt("id", after);
    return query;
  });
  const totalSales = paidOrders.reduce((sum, o) => sum + Number(o.total), 0);

  return {
    totalProducts: totalProducts || 0,
    activeProducts: activeProducts || 0,
    totalVariants: totalVariants || 0,
    activeVariants: activeVariants || 0,
    totalOrders: totalOrders || 0,
    pendingOrders: pendingOrders || 0,
    deliveredOrders: deliveredOrders || 0,
    totalCustomers: totalCustomers || 0,
    lowStockVariants: lowStockVariants || 0,
    totalSales,
  };
}

/* ---------------------------------------------------------------------- */
/* Dashboard overview: today, last 7 days, what needs doing               */
/* ---------------------------------------------------------------------- */

export interface DashboardDay {
  key: string;
  label: string;
  sales: number;
  orders: number;
}

export interface DashboardRecentOrder {
  id: string;
  order_number: string;
  full_name: string;
  total: number;
  status: import("@/types").OrderStatus;
  created_at: string;
}

export interface DashboardOverview {
  days: DashboardDay[];
  todayOrders: number;
  todaySales: number;
  yesterdayOrders: number;
  yesterdaySales: number;
  /** Orders waiting for the admin to confirm (online orders not yet paid are not counted). */
  toConfirm: number;
  /** Confirmed or processing: packed and sent next. */
  toShip: number;
  /** Confirmed / processing for more than LATE_DAYS days. */
  lateToShip: number;
  recent: DashboardRecentOrder[];
}

export const LATE_DAYS = 3;

function dayKey(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

export async function fetchDashboardOverview(): Promise<DashboardOverview> {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6); // local midnight, 6 days ago

  type WeekRow = { id: string; total: number; status: string; payment_status: string; created_at: string; paid_at: string | null; payment_reference_at: string | null };
  type OpenRow = { id: string; status: string; payment_status: string; payment_method: string; created_at: string };
  const since = start.toISOString();
  const [weekRows, open, recentRes] = await Promise.all([
    readOrderPages<WeekRow>((after) => {
      let query = supabase.from("orders").select("id,total,status,payment_status,created_at,paid_at,payment_reference_at")
        .or(`created_at.gte.${since},paid_at.gte.${since},payment_reference_at.gte.${since}`).order("id").limit(500);
      if (after) query = query.gt("id", after);
      return query;
    }),
    readOrderPages<OpenRow>((after) => {
      let query = supabase.from("orders").select("id,status,payment_status,payment_method,created_at").in("status", ["pending", "confirmed", "processing"]).order("id").limit(500);
      if (after) query = query.gt("id", after);
      return query;
    }),
    supabase.from("orders").select("id, order_number, full_name, total, status, created_at").order("created_at", { ascending: false }).limit(5),
  ]);
  if (recentRes.error) throw recentRes.error;

  const days: DashboardDay[] = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    days.push({ key: dayKey(d), label: i === 6 ? "Aaj" : d.toLocaleDateString("en-IN", { weekday: "short" }), sales: 0, orders: 0 });
  }
  const byKey = new Map(days.map((d) => [d.key, d]));
  for (const o of weekRows) {
    if (o.status === "cancelled") continue;
    const orderDay = byKey.get(dayKey(new Date(o.created_at)));
    if (orderDay) orderDay.orders += 1;
    if (o.payment_status === "paid") {
      const paidDay = byKey.get(dayKey(new Date(o.paid_at || o.payment_reference_at || o.created_at)));
      if (paidDay) paidDay.sales += Number(o.total);
    }
  }
  const toConfirm = open.filter((o) => o.status === "pending" && !(o.payment_method === "razorpay" && o.payment_status !== "paid")).length;
  const shipping = open.filter((o) => o.status === "confirmed" || o.status === "processing");
  const lateCutoff = Date.now() - LATE_DAYS * 24 * 60 * 60 * 1000;
  const lateToShip = shipping.filter((o) => new Date(o.created_at).getTime() < lateCutoff).length;

  const today = days[6];
  const yesterday = days[5];
  return {
    days,
    todayOrders: today.orders,
    todaySales: today.sales,
    yesterdayOrders: yesterday.orders,
    yesterdaySales: yesterday.sales,
    toConfirm,
    toShip: shipping.length,
    lateToShip,
    recent: (recentRes.data || []) as DashboardRecentOrder[],
  };
}
