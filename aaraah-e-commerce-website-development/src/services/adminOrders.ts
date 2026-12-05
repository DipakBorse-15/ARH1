import { supabase } from "@/lib/supabase";
import type { Order, OrderStatus, PaymentStatus } from "@/types";
import type { ShippingInput } from "@/services/orders";

/**
 * Order helpers for the phone admin screens.
 *
 * Every change here is "guarded": it only happens if the order is STILL in the status the
 * screen was showing. So a double-tap, or a second device that changed the order a moment
 * ago, can never apply the same step twice. They return false when the order had moved on.
 */

// Only what the list needs (no photos, no addresses) so a page of orders stays small.
const LIST_COLUMNS =
  "id, order_number, created_at, full_name, mobile, total, status, payment_status, payment_method, payment_reference, items:order_items(quantity)";

export const ORDERS_PAGE_SIZE = 20;

export type OrderListRow = Pick<
  Order,
  "id" | "order_number" | "created_at" | "full_name" | "mobile" | "total" | "status" | "payment_status" | "payment_method" | "payment_reference"
> & { items: { quantity: number }[] };

export interface OrdersPage {
  rows: OrderListRow[];
  hasMore: boolean;
}

/** Newest first, with a unique timestamp + ID cursor to retain rows sharing a timestamp. */
export async function fetchOrdersPageAdmin(opts: {
  /** "utr" = customer sent a UTR but the payment is not confirmed yet (still waiting for the admin to check). */
  status: OrderStatus | "all" | "utr";
  search: string;
  before?: Pick<OrderListRow, "created_at" | "id"> | null;
}): Promise<OrdersPage> {
  let q = supabase
    .from("orders")
    .select(LIST_COLUMNS)
    .order("created_at", { ascending: false }).order("id", { ascending: false })
    .limit(ORDERS_PAGE_SIZE + 1);

  if (opts.status === "utr") {
    q = q.eq("status", "pending").eq("payment_status", "pending").eq("payment_method", "upi").not("payment_reference", "is", null);
  } else if (opts.status !== "all") {
    q = q.eq("status", opts.status);
  }
  if (opts.before) q = q.or(`created_at.lt.${opts.before.created_at},and(created_at.eq.${opts.before.created_at},id.lt.${opts.before.id})`);

  // Letters, digits and spaces only, so nothing typed can break the filter.
  const term = opts.search.replace(/[^A-Za-z0-9 ]/g, "").trim();
  if (term) q = q.or(`order_number.ilike.%${term}%,full_name.ilike.%${term}%,mobile.ilike.%${term}%`);

  const { data, error } = await q;
  if (error) throw error;
  const all = (data || []) as unknown as OrderListRow[];
  return { rows: all.slice(0, ORDERS_PAGE_SIZE), hasMore: all.length > ORDERS_PAGE_SIZE };
}

async function guardedUpdate(
  orderId: string,
  fromStatuses: OrderStatus[],
  patch: Record<string, unknown>
): Promise<boolean> {
  const { data, error } = await supabase.from("orders").update(patch).eq("id", orderId).in("status", fromStatuses).select("id");
  if (error) throw error;
  return !!data && data.length > 0;
}

/** pending -> confirmed. For an unpaid UPI order the payment is marked received at the same time. */
export function confirmOrderGuarded(orderId: string, alsoMarkPaid: boolean): Promise<boolean> {
  const patch: { status: OrderStatus; payment_status?: PaymentStatus } = { status: "confirmed" };
  if (alsoMarkPaid) patch.payment_status = "paid";
  return guardedUpdate(orderId, ["pending"], patch);
}

/** confirmed -> processing */
export function startProcessingGuarded(orderId: string): Promise<boolean> {
  return guardedUpdate(orderId, ["confirmed"], { status: "processing" });
}

/** confirmed / processing -> shipped, saving the courier details in the same step. */
export function markShippedGuarded(orderId: string, input: ShippingInput): Promise<boolean> {
  return guardedUpdate(orderId, ["confirmed", "processing"], {
    status: "shipped",
    shipped_at: new Date().toISOString(),
    courier_name: input.courier_name.trim() || null,
    tracking_number: input.tracking_number.trim() || null,
    tracking_url: input.tracking_url.trim() || null,
  });
}

/** shipped -> delivered */
export function markDeliveredGuarded(orderId: string): Promise<boolean> {
  return guardedUpdate(orderId, ["shipped"], { status: "delivered" });
}

/** Return / cancelled-after-payment: the money was given back to the customer. Only a "paid" order can be refunded. */
export async function markRefundedGuarded(orderId: string, expected?: Pick<Order, "status" | "updated_at">): Promise<boolean> {
  let query = supabase.from("orders").update({ payment_status: "refunded" }).eq("id", orderId)
    .eq("payment_status", "paid").in("status", ["cancelled", "shipped", "delivered"]);
  if (expected) query = query.eq("status", expected.status).eq("updated_at", expected.updated_at);
  const { data, error } = await query.select("id");
  if (error) throw error;
  return !!data && data.length > 0;
}

/** Edit the courier details of an order that is already shipped / delivered. */
export async function saveCourierDetails(orderId: string, input: ShippingInput): Promise<void> {
  const { error } = await supabase
    .from("orders")
    .update({
      courier_name: input.courier_name.trim() || null,
      tracking_number: input.tracking_number.trim() || null,
      tracking_url: input.tracking_url.trim() || null,
    })
    .eq("id", orderId);
  if (error) throw error;
}

/** "Payment received" / "Order confirmed" email. Returns false if it could not be sent (the order itself is already saved). */
export async function sendPaymentConfirmedEmail(orderId: string): Promise<boolean> {
  try {
    const { data, error } = await supabase.functions.invoke("send-payment-confirmed-email", { body: { order_id: orderId } });
    return !error && !data?.error;
  } catch {
    return false;
  }
}

/* ---------------------------------------------------------------------- */
/* Laptop Orders board                                                    */
/* ---------------------------------------------------------------------- */

export type BoardOrder = OrderListRow & { courier_name: string | null; tracking_number: string | null };

/** Every order that is still moving (pending -> shipped), newest first. Delivered / cancelled live in the List view. */
export async function fetchBoardOrdersAdmin(): Promise<BoardOrder[]> {
  const all: BoardOrder[] = [];
  let after: string | null = null;
  while (true) {
    let query = supabase.from("orders")
      .select(`${LIST_COLUMNS}, courier_name, tracking_number`)
      .in("status", ["pending", "confirmed", "processing", "shipped"])
      .order("id").limit(300);
    if (after) query = query.gt("id", after);
    const { data, error } = await query;
    if (error) throw error;
    const page = (data || []) as unknown as BoardOrder[];
    if (!page.length) break;
    const next = page[page.length - 1].id;
    if (!next || next === after) throw new Error("Could not paginate orders.");
    all.push(...page);
    after = next;
  }
  return all.sort((a,b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id.localeCompare(a.id));
}
