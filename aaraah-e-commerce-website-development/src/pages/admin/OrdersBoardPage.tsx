import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { SEO } from "@/components/ui/SEO";
import { LoadingState, ErrorState } from "@/components/ui/States";
import { formatINR } from "@/components/product/PriceDisplay";
import { OrdersViewSwitch } from "@/components/admin/OrdersViewSwitch";
import { AdminIcon } from "@/layouts/AdminIcon";
import { useToast } from "@/contexts/ToastContext";
import {
  confirmOrderGuarded,
  fetchBoardOrdersAdmin,
  markDeliveredGuarded,
  markShippedGuarded,
  sendPaymentConfirmedEmail,
  startProcessingGuarded,
  type BoardOrder,
} from "@/services/adminOrders";
import { sendShippedEmail, type ShippingInput } from "@/services/orders";
import { LATE_DAYS } from "@/services/admin";
import { friendlyError } from "@/lib/supabase";
import type { OrderStatus } from "@/types";

const COLUMNS: { status: OrderStatus; title: string; hint: string }[] = [
  { status: "pending", title: "Pending", hint: "Confirm karna baaki" },
  { status: "confirmed", title: "Confirmed", hint: "Pack karo" },
  { status: "processing", title: "Processing", hint: "Ship karna baaki" },
  { status: "shipped", title: "Shipped", hint: "Delivery ka wait" },
];

const AUTO_REFRESH_MS = 60_000;

function ageDays(iso: string): number {
  return Math.floor((Date.now() - new Date(iso).getTime()) / (24 * 60 * 60 * 1000));
}

function ageText(iso: string): string {
  const d = ageDays(iso);
  if (d >= 1) return `${d} din purana`;
  const h = Math.floor((Date.now() - new Date(iso).getTime()) / (60 * 60 * 1000));
  return h >= 1 ? `${h} ghante pehle` : "abhi aaya";
}

/** Laptop Orders: one column per stage, one button for the next step. Same guarded steps and emails as the phone app. */
export default function OrdersBoardPage() {
  const { show } = useToast();
  const [sp] = useSearchParams();
  const q = (sp.get("q") || "").trim().toLowerCase();

  const [orders, setOrders] = useState<BoardOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [onlyLate, setOnlyLate] = useState(false);
  const [onlyPaid, setOnlyPaid] = useState(false);
  const [visibleLimits, setVisibleLimits] = useState<Partial<Record<OrderStatus, number>>>({});
  const [shipping, setShipping] = useState<BoardOrder | null>(null);
  const [ship, setShip] = useState<ShippingInput>({ courier_name: "", tracking_number: "", tracking_url: "" });
  const loadedAt = useRef(0);

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setError(null);
      try {
        setOrders(await fetchBoardOrdersAdmin());
        loadedAt.current = Date.now();
      } catch (err) {
        if (!silent) setError(friendlyError(err, "Orders load nahi ho paye. Internet check karo."));
      } finally {
        if (!silent) setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible" && !busyId && !shipping) void load(true);
    }, AUTO_REFRESH_MS);
    return () => clearInterval(t);
  }, [load, busyId, shipping]);

  const visible = useMemo(() => {
    return orders.filter((o) => {
      if (q && !(o.order_number.toLowerCase().includes(q) || o.full_name.toLowerCase().includes(q) || (o.mobile || "").toLowerCase().includes(q))) return false;
      if (onlyPaid && o.payment_status !== "paid") return false;
      if (onlyLate && !((o.status === "confirmed" || o.status === "processing") && ageDays(o.created_at) >= LATE_DAYS)) return false;
      return true;
    });
  }, [orders, q, onlyLate, onlyPaid]);

  const isRazorpayUnpaid = (o: BoardOrder) => o.payment_method === "razorpay" && o.payment_status !== "paid";
  const paidOrCod = (o: BoardOrder) => o.payment_status === "paid" || o.payment_method === "cod";

  async function run(o: BoardOrder, fn: () => Promise<void>) {
    if (busyId) return;
    setBusyId(o.id);
    try {
      await fn();
    } catch (err) {
      show((err as Error).message || friendlyError(err), "error");
    } finally {
      setBusyId(null);
      await load(true);
    }
  }

  const movedOn = () => show("Ye order kisi aur ne badal diya. Board refresh ho gaya.", "info");

  function confirmOrder(o: BoardOrder) {
    const upiUnpaid = o.payment_method === "upi" && o.payment_status !== "paid";
    const isCod = o.payment_method === "cod";
    void run(o, async () => {
      if (upiUnpaid && !confirm(`Kya ₹${o.total} tumhare UPI app / bank mein aa chuka hai?\n\nTabhi OK dabao. Payment received mark hoga aur customer ko email jayega.`)) return;
      const ok = await confirmOrderGuarded(o.id, upiUnpaid);
      if (!ok) return movedOn();
      show(upiUnpaid ? "Order confirmed, payment received" : "Order confirmed", "success");
      if (upiUnpaid || isCod) {
        const sent = await sendPaymentConfirmedEmail(o.id);
        if (!sent) show("Order update ho gaya, par customer ko email nahi ja paya.", "error");
      }
    });
  }

  function startProcessing(o: BoardOrder) {
    void run(o, async () => {
      const ok = await startProcessingGuarded(o.id);
      if (!ok) return movedOn();
      show("Processing shuru", "success");
    });
  }

  function openShip(o: BoardOrder) {
    if (!paidOrCod(o)) return show("Payment abhi confirm nahi hua. Pehle order confirm karo.", "error");
    setShip({ courier_name: "", tracking_number: "", tracking_url: "" });
    setShipping(o);
  }

  function submitShip() {
    const o = shipping;
    if (!o) return;
    if (!ship.courier_name.trim()) return show("Courier ka naam daalo (jaise India Post, Delhivery).", "error");
    const url = ship.tracking_url.trim();
    if (url && !/^https?:\/\//i.test(url)) return show("Tracking link http:// ya https:// se shuru hona chahiye.", "error");
    void run(o, async () => {
      const ok = await markShippedGuarded(o.id, ship);
      setShipping(null);
      if (!ok) return movedOn();
      show("Shipped mark ho gaya", "success");
      const sent = await sendShippedEmail(o.id);
      if (!sent) show("Shipped ho gaya, par customer ko email nahi ja paya. Order kholkar 'email again' karo.", "error");
    });
  }

  function markDelivered(o: BoardOrder) {
    void run(o, async () => {
      if (!paidOrCod(o)) return show("Payment confirm nahi hai, delivered mark nahi ho sakta.", "error");
      if (!confirm("Order deliver ho gaya? Customer ko review-request email jayega.")) return;
      const ok = await markDeliveredGuarded(o.id);
      if (!ok) return movedOn();
      show("Delivered mark ho gaya", "success");
      const sent = await sendShippedEmail(o.id, "delivered");
      if (!sent) show("Delivered ho gaya, par review-request email nahi ja paya.", "error");
    });
  }

  const chip = (on: boolean) => `rounded-full px-3.5 py-1.5 text-sm font-medium ${on ? "bg-rose-900 text-white" : "border border-stone-300 bg-white text-stone-600 hover:bg-stone-50"}`;
  const btnPrimary = "mt-3 w-full rounded-lg bg-rose-900 py-2 text-sm font-semibold text-white hover:bg-rose-800 disabled:opacity-50";
  const btnSecondary = "mt-3 w-full rounded-lg border border-rose-900 py-2 text-sm font-semibold text-rose-900 hover:bg-rose-50 disabled:opacity-50";

  return (
    <div>
      <SEO title="Orders" canonicalPath="/admin/orders" />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h1 className="font-serif text-2xl font-semibold text-stone-900">Orders</h1>
        <OrdersViewSwitch current="board" />
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <button type="button" className={chip(onlyPaid)} onClick={() => setOnlyPaid((v) => !v)}>
            Sirf paid
          </button>
          <button type="button" className={chip(onlyLate)} onClick={() => setOnlyLate((v) => !v)}>
            Late ({LATE_DAYS}+ din)
          </button>
          <button type="button" onClick={() => void load()} disabled={loading} className="flex items-center gap-1.5 rounded-full border border-stone-300 bg-white px-3.5 py-1.5 text-sm font-medium text-rose-900 hover:bg-stone-50 disabled:opacity-50">
            <AdminIcon name="refresh" size={15} />
            Refresh
          </button>
        </div>
      </div>
      {q && (
        <p className="mb-3 text-sm text-stone-600">
          “{sp.get("q")}” ke liye dikha rahe hain · <Link to="/admin/orders?view=board" className="font-medium text-rose-900 hover:underline">Search hatao</Link>
        </p>
      )}

      {loading && <LoadingState label="Loading orders…" />}
      {!loading && error && <ErrorState message={error} onRetry={() => void load()} />}

      {!loading && !error && (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
          {COLUMNS.map((col) => {
            const rows = visible.filter((o) => o.status === col.status);
            const limit = visibleLimits[col.status] ?? 40;
            return (
              <section key={col.status} className="min-w-0 rounded-2xl bg-stone-200/50 p-3">
                <div className="mb-3 flex items-baseline gap-2 px-1">
                  <h2 className="text-sm font-semibold text-stone-900">{col.title}</h2>
                  <span className="rounded-full bg-white px-2 text-xs font-semibold text-stone-600">{rows.length}</span>
                  <span className="ml-auto truncate text-[11px] text-stone-400">{col.hint}</span>
                </div>
                <div className="space-y-2.5">
                  {rows.length === 0 && <p className="px-1 py-6 text-center text-xs text-stone-400">Koi order nahi</p>}
                  {rows.slice(0, limit).map((o) => {
                    const qty = (o.items || []).reduce((s, i) => s + i.quantity, 0);
                    const late = (o.status === "confirmed" || o.status === "processing") && ageDays(o.created_at) >= LATE_DAYS;
                    const busy = busyId === o.id;
                    return (
                      <article key={o.id} className={`rounded-xl border bg-white p-3 ${late ? "border-rose-300" : "border-stone-200"}`}>
                        <Link to={`/admin/orders/${o.id}`} className="block">
                          <div className="flex items-start justify-between gap-2">
                            <p className="truncate text-sm font-semibold text-stone-900">{o.order_number}</p>
                            <p className="shrink-0 text-sm font-semibold text-stone-900">{formatINR(Number(o.total))}</p>
                          </div>
                          <p className="mt-0.5 truncate text-sm text-stone-600">
                            {o.full_name} · {qty} item{qty === 1 ? "" : "s"}
                          </p>
                          <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-stone-500">
                            <span className={o.payment_status === "paid" ? "font-medium text-emerald-700" : "text-stone-500"}>
                              {o.payment_method.toUpperCase()} · {o.payment_status}
                            </span>
                            <span className={late ? "font-medium text-rose-600" : ""}>{ageText(o.created_at)}</span>
                          </p>
                          {o.status === "shipped" && o.courier_name && (
                            <p className="mt-1 truncate text-xs text-stone-500">
                              {o.courier_name}
                              {o.tracking_number ? ` · ${o.tracking_number}` : ""}
                            </p>
                          )}
                        </Link>

                        {o.status === "pending" &&
                          (isRazorpayUnpaid(o) ? (
                            <p className="mt-3 rounded-lg bg-stone-100 py-2 text-center text-xs font-medium text-stone-500">Payment ka wait (30 min me cancel)</p>
                          ) : (
                            <button type="button" className={btnPrimary} disabled={busy} onClick={() => confirmOrder(o)}>
                              {busy ? "Ho raha hai…" : "Confirm"}
                            </button>
                          ))}
                        {o.status === "confirmed" && (
                          <div className="flex gap-2">
                            <button type="button" className={btnSecondary} disabled={busy} onClick={() => startProcessing(o)}>
                              Process
                            </button>
                            <button type="button" className={btnPrimary} disabled={busy} onClick={() => openShip(o)}>
                              Ship
                            </button>
                          </div>
                        )}
                        {o.status === "processing" && (
                          <button type="button" className={btnPrimary} disabled={busy} onClick={() => openShip(o)}>
                            Ship + courier
                          </button>
                        )}
                        {o.status === "shipped" && (
                          <button type="button" className={btnSecondary} disabled={busy} onClick={() => markDelivered(o)}>
                            {busy ? "Ho raha hai…" : "Delivered"}
                          </button>
                        )}
                      </article>
                    );
                  })}
                  {rows.length > limit && <button type="button" onClick={() => setVisibleLimits((old) => ({ ...old, [col.status]: limit + 40 }))} className="w-full rounded-lg border border-stone-300 bg-white py-2 text-sm font-medium text-rose-900">Show more ({rows.length - limit})</button>}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {shipping && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl">
            <h2 className="text-base font-semibold text-stone-900">Ship {shipping.order_number}</h2>
            <p className="mt-1 text-sm text-stone-500">Courier ki details daalo. Customer ko shipped email jayega.</p>
            <label className="mt-4 block text-xs font-medium text-stone-500">Courier ka naam *</label>
            <input
              autoFocus
              value={ship.courier_name}
              onChange={(e) => setShip({ ...ship, courier_name: e.target.value })}
              placeholder="India Post, Delhivery…"
              className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-base focus:border-rose-900 focus:outline-none"
            />
            <label className="mt-3 block text-xs font-medium text-stone-500">Tracking number</label>
            <input
              value={ship.tracking_number}
              onChange={(e) => setShip({ ...ship, tracking_number: e.target.value })}
              className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-base focus:border-rose-900 focus:outline-none"
            />
            <label className="mt-3 block text-xs font-medium text-stone-500">Tracking link</label>
            <input
              value={ship.tracking_url}
              onChange={(e) => setShip({ ...ship, tracking_url: e.target.value })}
              placeholder="https://…"
              className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-base focus:border-rose-900 focus:outline-none"
            />
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setShipping(null)} className="rounded-full border border-stone-300 px-4 py-2 text-sm">
                Cancel
              </button>
              <button type="button" onClick={submitShip} disabled={!!busyId} className="rounded-full bg-rose-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
                Mark shipped
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
