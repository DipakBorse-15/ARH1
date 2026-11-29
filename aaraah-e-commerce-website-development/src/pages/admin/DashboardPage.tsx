import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { SEO } from "@/components/ui/SEO";
import { LoadingState, ErrorState } from "@/components/ui/States";
import { formatINR } from "@/components/product/PriceDisplay";
import { StatusBadge, formatWhen } from "@/components/admin/orderUi";
import { useAuth } from "@/contexts/AuthContext";
import { fetchDashboardOverview, fetchDashboardStats, LATE_DAYS, type DashboardOverview } from "@/services/admin";
import { friendlyError } from "@/lib/supabase";
import type { DashboardStats } from "@/types";

/** "+2 kal se" / "−1 kal se" / "kal jitna". */
function delta(now: number, before: number, money = false): { text: string; tone: "up" | "down" | "same" } {
  if (now === before) return { text: "kal jitna", tone: "same" };
  if (money && before > 0) {
    const pct = Math.round(((now - before) / before) * 100);
    return { text: `${pct > 0 ? "+" : "−"}${Math.abs(pct)}% kal se`, tone: pct > 0 ? "up" : "down" };
  }
  const diff = now - before;
  return { text: `${diff > 0 ? "+" : "−"}${Math.abs(diff)} kal se`, tone: diff > 0 ? "up" : "down" };
}

const TONE = { up: "text-emerald-700", down: "text-rose-600", same: "text-stone-400" } as const;

export default function DashboardPage() {
  const { profile } = useAuth();
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [overview, setOverview] = useState<DashboardOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void load();
  }, []);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const [s, o] = await Promise.all([fetchDashboardStats(), fetchDashboardOverview()]);
      setStats(s);
      setOverview(o);
    } catch (err) {
      setError(friendlyError(err, "Could not load dashboard stats."));
    } finally {
      setLoading(false);
    }
  }

  if (loading) return <LoadingState label="Loading dashboard…" />;
  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!stats || !overview) return null;

  const first = (profile?.full_name || "").trim().split(/\s+/)[0] || "Admin";
  const dateText = new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" });
  const maxSales = Math.max(1, ...overview.days.map((d) => d.sales));

  const dOrders = delta(overview.todayOrders, overview.yesterdayOrders);
  const dSales = delta(overview.todaySales, overview.yesterdaySales, true);

  const tasks = [
    { count: overview.toConfirm, text: "orders confirm karo", to: "/admin/orders" },
    { count: overview.toShip, text: "orders pack / ship karo", to: "/admin/orders" },
    { count: overview.lateToShip, text: `orders ${LATE_DAYS} din se zyada purane, ship nahi hue`, to: "/admin/orders", warn: true },
    { count: stats.lowStockVariants, text: "colours ka stock kam hai", to: "/admin/products", warn: true },
  ].filter((t) => t.count > 0);

  const overall = [
    { label: "Product designs", value: `${stats.activeProducts} / ${stats.totalProducts}` },
    { label: "Colours (SKUs)", value: `${stats.activeVariants} / ${stats.totalVariants}` },
    { label: "Total orders", value: stats.totalOrders },
    { label: "Delivered", value: stats.deliveredOrders },
    { label: "Customers", value: stats.totalCustomers },
    { label: "Total sales (paid)", value: formatINR(stats.totalSales) },
  ];

  return (
    <div className="mx-auto max-w-6xl">
      <SEO title="Admin Dashboard" canonicalPath="/admin" />

      <div className="mb-6 flex flex-wrap items-center gap-3">
        <div>
          <h1 className="font-serif text-2xl font-semibold text-stone-900">Namaste, {first}</h1>
          <p className="text-sm text-stone-500">{dateText}</p>
        </div>
        <div className="ml-auto hidden items-center gap-2 md:flex">
          <Link to="/admin/import" className="rounded-lg border border-stone-300 bg-white px-3.5 py-2 text-sm font-medium text-stone-700 hover:bg-stone-50">
            Import
          </Link>
          <Link to="/admin/coupons" className="rounded-lg border border-stone-300 bg-white px-3.5 py-2 text-sm font-medium text-stone-700 hover:bg-stone-50">
            Coupon
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-4">
        <Card label="Aaj ke orders" value={overview.todayOrders} note={dOrders.text} tone={dOrders.tone} to="/admin/orders" />
        <Card label="Aaj ki sales" value={formatINR(overview.todaySales)} note={dSales.text} tone={dSales.tone} to="/admin/orders" />
        <Card label="Ship karne hain" value={overview.toShip} note={overview.lateToShip > 0 ? `${overview.lateToShip} late` : "koi late nahi"} tone={overview.lateToShip > 0 ? "down" : "same"} to="/admin/orders" />
        <Card label="Low stock" value={stats.lowStockVariants} note={stats.lowStockVariants > 0 ? "restock karo" : "sab theek"} tone={stats.lowStockVariants > 0 ? "down" : "same"} to="/admin/products" />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <section className="rounded-2xl border border-stone-200 bg-white p-5">
          <h2 className="mb-4 text-sm font-semibold text-stone-900">Pichhle 7 din ki sales</h2>
          <div className="flex h-40 items-end gap-3">
            {overview.days.map((d, i) => (
              <div key={d.key} className="flex h-full min-w-0 flex-1 flex-col justify-end" title={`${d.label}: ${formatINR(d.sales)} · ${d.orders} orders`}>
                <p className="mb-1 truncate text-center text-[10px] text-stone-400">{d.sales > 0 ? formatINR(d.sales) : ""}</p>
                <div
                  className={`w-full rounded-t-md ${i === 6 ? "bg-rose-900" : "bg-rose-200"}`}
                  style={{ height: `${Math.max(d.sales > 0 ? 6 : 2, (d.sales / maxSales) * 100)}%` }}
                />
              </div>
            ))}
          </div>
          <div className="mt-2 flex gap-3">
            {overview.days.map((d) => (
              <span key={d.key} className="flex-1 text-center text-[11px] text-stone-500">
                {d.label}
              </span>
            ))}
          </div>
        </section>

        <section className="rounded-2xl border border-stone-200 bg-white p-5">
          <h2 className="mb-3 text-sm font-semibold text-stone-900">Aaj karna hai</h2>
          {tasks.length === 0 ? (
            <p className="py-6 text-center text-sm text-stone-500">Sab kaam ho gaya. 🎉</p>
          ) : (
            <ul>
              {tasks.map((t) => (
                <li key={t.text} className="border-t border-stone-100 first:border-t-0">
                  <Link to={t.to} className="flex items-center gap-3 py-3 text-sm hover:text-rose-900">
                    <span className={`flex h-7 min-w-7 items-center justify-center rounded-full px-2 text-xs font-bold ${t.warn ? "bg-rose-100 text-rose-700" : "bg-amber-100 text-amber-800"}`}>{t.count}</span>
                    <span className="min-w-0 flex-1 text-stone-700">{t.text}</span>
                    <span className="text-xs font-semibold text-rose-900">Open →</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="mt-4 rounded-2xl border border-stone-200 bg-white p-5">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-stone-900">Recent orders</h2>
          <Link to="/admin/orders" className="text-xs font-semibold text-rose-900 hover:underline">
            Sab dekho →
          </Link>
        </div>
        {overview.recent.length === 0 ? (
          <p className="py-4 text-center text-sm text-stone-500">Abhi tak koi order nahi.</p>
        ) : (
          <ul>
            {overview.recent.map((o) => (
              <li key={o.id} className="border-t border-stone-100 first:border-t-0">
                <Link to={`/admin/orders/${o.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3 text-sm hover:bg-stone-50">
                  <span className="font-medium text-stone-900">{o.order_number}</span>
                  <span className="min-w-0 flex-1 truncate text-stone-600">{o.full_name}</span>
                  <span className="text-xs text-stone-400">{formatWhen(o.created_at)}</span>
                  <span className="font-medium text-stone-800">{formatINR(Number(o.total))}</span>
                  <StatusBadge status={o.status} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <h2 className="mb-3 mt-8 text-xs font-semibold uppercase tracking-wide text-stone-400">Overall</h2>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
        {overall.map((c) => (
          <div key={c.label} className="rounded-xl bg-white p-4 ring-1 ring-stone-200">
            <p className="text-[11px] font-medium text-stone-400">{c.label}</p>
            <p className="mt-1 text-lg font-semibold text-stone-900">{c.value}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

function Card({ label, value, note, tone, to }: { label: string; value: string | number; note: string; tone: "up" | "down" | "same"; to: string }) {
  return (
    <Link to={to} className="rounded-2xl border border-stone-200 bg-white p-4 transition hover:border-rose-900/40 md:p-5">
      <p className="text-xs font-medium text-stone-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-stone-900">{value}</p>
      <p className={`mt-0.5 text-xs font-medium ${TONE[tone]}`}>{note}</p>
    </Link>
  );
}
