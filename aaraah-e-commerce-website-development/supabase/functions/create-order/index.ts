// Supabase Edge Function: create-order
//
// Runs server-side (Deno) so pricing, stock and totals are always
// re-verified from the database — the browser is never trusted for money.
//
// Deploy:   supabase functions deploy create-order
// Invoke:   supabase.functions.invoke('create-order', { body: { items, address, payment_method } })
//
// Payment: Razorpay only. This function reserves the stock, saves the order as "pending / payment pending"
// and creates the matching Razorpay order. The customer then pays in the Razorpay window on the order page;
// the `razorpay-payment` function marks the order paid (and sends the mails / phone alert / empties the cart).
// An order that is not paid within 30 minutes is cancelled by the database job (migration 0045), stock goes back.
//
// Required secrets (set with `supabase secrets set`):
//   SUPABASE_URL              (auto-provided)
//   SUPABASE_SERVICE_ROLE_KEY (auto-provided, never sent to the frontend)
//   RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET  (Razorpay dashboard -> API keys; test keys first, live keys later)

import { createClient } from "npm:@supabase/supabase-js@2";

interface IncomingItem {
  variant_id: string;
  quantity: number;
}

interface Payload {
  items: IncomingItem[];
  full_name: string;
  mobile: string;
  email: string;
  address_line1: string;
  address_line2?: string;
  city: string;
  state: string;
  pincode: string;
  payment_method: "cod" | "upi" | "razorpay";
  coupon_code?: string;
  /** "Buy Now" order (not from the cart): the customer's cart must be left untouched. */
  buy_now?: boolean;
}

// Indian mobile rule — SAME as normalizeMobile() in src/lib/validators.ts (keep both in sync).
// 10 digits starting 6-9, optional +91 / 91 / 0 in front. Returns the plain 10 digits or null.
function normalizeMobile(value: unknown): string | null {
  const compact = String(value ?? "").replace(/[\s\-().]/g, "");
  const m = /^(?:\+?91|0)?([6-9]\d{9})$/.exec(compact);
  return m ? m[1] : null;
}

const VALID_PAYMENT_METHODS = new Set(["cod", "upi", "razorpay"]);
// Only Razorpay is switched on. The old manual UPI + UTR flow is off (old UPI orders still work in the admin).
// Cash on Delivery is switched off for launch. To turn it back on, add "cod" here
// (and set COD_ENABLED = true in src/pages/CheckoutPage.tsx).
const ENABLED_PAYMENT_METHODS = new Set(["razorpay"]);

// Order-attempt limits per customer (protects the stock and the payment gateway from someone who keeps creating
// orders and abandoning them). A normal customer never comes near these. Retrying the SAME order within 2 minutes
// is not counted (it gets the same order back).
const PAY_MINUTES = 30; // keep the same as PAY_MINUTES in razorpay-payment (and expire_razorpay_orders(30), migration 0045)
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return json({ error: "Missing Authorization header" }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    // Client scoped to the caller — used only to identify the user.
    const userClient = createClient(supabaseUrl, serviceKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: userError } = await userClient.auth.getUser();
    if (userError || !userData?.user) {
      return json({ error: "Not authenticated" }, 401);
    }
    const userId = userData.user.id;

    // Admin client for trusted reads/writes (bypasses RLS intentionally,
    // because we perform our own authorization + validation here).
    const admin = createClient(supabaseUrl, serviceKey);

    const payload = (await req.json()) as Payload;
    if (!payload.items?.length) return json({ error: "Cart is empty" }, 400);
    if (!payload.full_name || !payload.mobile || !payload.email || !payload.address_line1 || !payload.city || !payload.state || !payload.pincode) {
      return json({ error: "Missing required address fields" }, 400);
    }
    if (!VALID_PAYMENT_METHODS.has(payload.payment_method)) {
      return json({ error: "Invalid payment method" }, 400);
    }
    if (!ENABLED_PAYMENT_METHODS.has(payload.payment_method)) {
      return json({ error: "Cash on Delivery is coming soon. Please pay online." }, 400);
    }

    // ---- Input checks (never trust the browser) --------------------------------
    if (!Array.isArray(payload.items) || payload.items.length > 30) return json({ error: "Invalid cart" }, 400);
    const merged = new Map<string, number>();
    for (const it of payload.items) {
      const qty = Number(it?.quantity);
      if (typeof it?.variant_id !== "string" || !it.variant_id) return json({ error: "Invalid product in cart" }, 400);
      if (!Number.isInteger(qty) || qty < 1 || qty > 20) {
        return json({ error: "Quantity must be a whole number between 1 and 20" }, 400);
      }
      merged.set(it.variant_id, (merged.get(it.variant_id) ?? 0) + qty);
    }
    payload.items = Array.from(merged, ([variant_id, quantity]) => ({ variant_id, quantity }));
    if (payload.items.some((i) => i.quantity > 20)) return json({ error: "Quantity must be between 1 and 20" }, 400);

    const clean = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
    payload.full_name = clean(payload.full_name, 100);
    payload.mobile = clean(payload.mobile, 20);
    payload.email = clean(payload.email, 150);
    payload.address_line1 = clean(payload.address_line1, 200);
    payload.address_line2 = clean(payload.address_line2, 200);
    payload.city = clean(payload.city, 80);
    payload.state = clean(payload.state, 80);
    payload.pincode = clean(payload.pincode, 6);
    const couponCode = clean(payload.coupon_code, 30).toUpperCase();
    if (!payload.full_name || !payload.address_line1 || !payload.city || !payload.state) {
      return json({ error: "Missing required address fields" }, 400);
    }
    const cleanMobile = normalizeMobile(payload.mobile);
    if (!cleanMobile) return json({ error: "Enter a valid 10-digit mobile number" }, 400);
    payload.mobile = cleanMobile; // stored as plain 10 digits (no +91 / 0)
    const buyNow = payload.buy_now === true;
    if (!/^\S+@\S+\.\S+$/.test(payload.email)) return json({ error: "Enter a valid email address" }, 400);
    if (!/^\d{6}$/.test(payload.pincode)) return json({ error: "Enter a valid 6-digit pincode" }, 400);

    // All DB changes (old reservation cancellation, current price/stock, coupon,
    // order and items) are now one service-only transaction. No gateway calls
    // take place inside the database transaction.
    const { data: order, error: reservationError } = await admin.rpc("reserve_checkout_order", {
      p_user_id: userId, p_payload: { ...payload, coupon_code: couponCode, buy_now: buyNow },
    });
    if (reservationError) {
      console.error("Checkout reservation failed", reservationError.code);
      if (reservationError.code === "P0001") return json({ error: reservationError.message || "Please refresh your cart and try again." }, 409);
      return json({ error: "Could not prepare your checkout. Please try again." }, 503);
    }
    if (order?.state === "preparing") return json({ error: "Your payment is being prepared. Please try again shortly." }, 409);
    if (order?.state === "rate_limited") return json({ error: "Too many order attempts in a short time. Please try again later." }, 429);
    if (!order?.id || !order.order_number || !Number.isFinite(Number(order.total)) || Number(order.total) < 1) {
      return json({ error: "Could not prepare your checkout. Please try again." }, 503);
    }
    const total = Number(order.total);
    if (order.state === "existing" && order.razorpay_order_id) {
      return json({ order_id: order.id, order_number: order.order_number, total });
    }
    if (order.state !== "created") return json({ error: "Could not prepare your checkout. Please try again." }, 503);
    const abandon = async () => {
      const { error } = await admin.from("orders").update({ status: "cancelled", cancel_reason: "abandoned" })
        .eq("id", order.id).eq("status", "pending").eq("payment_status", "pending").is("razorpay_order_id", null);
      if (error) console.error("Reservation cancellation failed", error.code);
    };

    // Create the matching Razorpay order (the payment window needs it). If Razorpay cannot be reached the order is
    // cancelled right away (the stock trigger puts the stock back) and the customer can simply try again.
    let razorpayOrderId: string;
    try {
      razorpayOrderId = await createRazorpayOrder(order.id, order.order_number, total);
    } catch (e) {
      console.error("razorpay order failed", e);
      await abandon();
      return json({ error: "Online payment is not available right now. Please try again in a few minutes." }, 400);
    }
    const { data: linked, error: linkError } = await admin.from("orders").update({ razorpay_order_id: razorpayOrderId })
      .eq("id", order.id).eq("status", "pending").eq("payment_status", "pending").is("razorpay_order_id", null).select("id");
    if (linkError || !linked?.length) {
      console.error("Gateway link failed", linkError?.code);
      await abandon();
      return json({ error: "Could not start the payment. Please try again." }, 500);
    }

    // No mail, phone alert or cart change here: all of that happens when the money really arrives
    // (razorpay-payment function). An order that is never paid is cancelled after 30 minutes without disturbing anyone.
    // The payment window needs these; sending them now saves the order page a second server call.
    const payInfo = {
      key_id: Deno.env.get("RAZORPAY_KEY_ID"),
      razorpay_order_id: razorpayOrderId,
      amount: Math.round(total * 100),
      currency: "INR",
      expires_at: new Date(new Date(order.created_at).getTime() + PAY_MINUTES * 60_000).toISOString(),
    };
    return json({ order_id: order.id, order_number: order.order_number, total, pay: payInfo });
  } catch (err) {
    console.error(err);
    return json({ error: "Unexpected server error" }, 500);
  }
});

// Razorpay Orders API: amount is in paise. `receipt` = our order number (max 40 characters).
async function createRazorpayOrder(orderId: string, orderNumber: string, totalRupees: number): Promise<string> {
  const keyId = Deno.env.get("RAZORPAY_KEY_ID");
  const keySecret = Deno.env.get("RAZORPAY_KEY_SECRET");
  if (!keyId || !keySecret) throw new Error("RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET secrets are not set");
  const res = await fetch("https://api.razorpay.com/v1/orders", {
    method: "POST",
    headers: { Authorization: `Basic ${btoa(`${keyId}:${keySecret}`)}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      amount: Math.round(totalRupees * 100),
      currency: "INR",
      receipt: orderNumber,
      notes: { order_id: orderId, order_number: orderNumber },
    }),
    signal: AbortSignal.timeout(10000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || typeof data?.id !== "string") throw new Error(`Razorpay ${res.status}: ${data?.error?.description ?? "no order id"}`);
  return data.id;
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}