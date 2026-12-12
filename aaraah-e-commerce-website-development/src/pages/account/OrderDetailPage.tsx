import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useCart } from "@/contexts/CartContext";
import { SEO } from "@/components/ui/SEO";
import { LoadingState, ErrorState } from "@/components/ui/States";
import { formatINR } from "@/components/product/PriceDisplay";
import { UpiPaymentCard } from "@/components/payment/UpiPaymentCard";
import { RazorpayPaymentCard } from "@/components/payment/RazorpayPaymentCard";
import { useLiveOrder } from "@/hooks/useLiveOrder";
import { useToast } from "@/contexts/ToastContext";
import { CancelOrderError, cancelOrder, paymentMethodLabel } from "@/services/orders";
import { friendlyError } from "@/lib/supabase";
import { imgSrc } from "@/lib/imgProxy";

// Customers can cancel only until the order ships.
const CUSTOMER_CANCELLABLE = ["pending", "confirmed", "processing"];

export default function OrderDetailPage() {
  const { orderId } = useParams();
  const { order, loading, error, refetch } = useLiveOrder(orderId);
  const { show } = useToast();
  const [cancelling, setCancelling] = useState(false);
  const [rebuying, setRebuying] = useState(false);
  const { addItem } = useCart();
  const navigate = useNavigate();

  // Puts every item of this order back into the cart (items that are gone or sold out are skipped with a message).
  async function handleBuyAgain() {
    if (!order?.items?.length) return;
    setRebuying(true);
    let added = 0;
    for (const it of order.items) {
      if (it.variant_id && (await addItem(it.variant_id, it.quantity))) added++;
    }
    setRebuying(false);
    if (added > 0) navigate("/cart");
  }

  async function handleCancel() {
    if (!order) return;
    if (!confirm("Are you sure you want to cancel this order? This cannot be undone.")) return;
    setCancelling(true);
    try {
      const res = await cancelOrder(order.id);
      show(
        res.emailed ? "Your order has been cancelled. We've emailed you the details." : "Your order has been cancelled.",
        "success"
      );
    } catch (err) {
      show(err instanceof CancelOrderError ? err.message : friendlyError(err, "Could not cancel the order. Please try again."), "error");
    } finally {
      // Always re-read: shows the new status, or the real one if it changed meanwhile.
      await refetch();
      setCancelling(false);
    }
  }

  if (loading) return <LoadingState />;
  if (error) return <ErrorState message={error} />;
  if (!order) return <ErrorState message="Order not found." />;

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
      <SEO title={`Order ${order.order_number}`} canonicalPath={`/account/orders/${order.id}`} />
      <Link to="/account/orders" className="text-sm text-rose-900 hover:underline">
        ← Back to orders
      </Link>
      <h1 className="mt-2 mb-1 font-serif text-2xl font-semibold text-stone-900">Order {order.order_number}</h1>
      <p className="mb-6 text-sm text-stone-500">
        Placed on {new Date(order.created_at).toLocaleString("en-IN")} · Status:{" "}
        <span className="font-medium capitalize text-stone-800">{order.status}</span>
      </p>

      {(order.status === "shipped" || order.status === "delivered") && (order.courier_name || order.tracking_number) && (
        <div className="mb-6 rounded-2xl border border-emerald-200 bg-emerald-50 p-5 text-sm text-emerald-900">
          <h2 className="mb-1 font-semibold">{order.status === "delivered" ? "Delivered" : "Your order is on the way"}</h2>
          {order.courier_name && <p>Courier: <b>{order.courier_name}</b></p>}
          {order.tracking_number && <p>Tracking number: <b>{order.tracking_number}</b></p>}
          {order.tracking_url && /^https?:\/\//i.test(order.tracking_url) && (
            <a href={order.tracking_url} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block rounded-full bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800">
              Track package
            </a>
          )}
        </div>
      )}

      <div className="mb-6 rounded-2xl border border-stone-200 p-5">
        <h2 className="mb-3 text-sm font-semibold text-stone-900">Items</h2>
        <div className="space-y-3">
          {order.items?.map((item) => (
            <div key={item.id} className="flex gap-3 text-sm">
              <div className="h-16 w-14 flex-shrink-0 overflow-hidden rounded bg-stone-100">
                {item.image_url && <img src={imgSrc(item.image_url)} className="h-full w-full object-cover" alt="" />}
              </div>
              <div className="flex-1">
                <p className="text-stone-800">{item.product_name}</p>
                <p className="text-xs text-stone-400">
                  {item.color} · SKU {item.sku} · Qty {item.quantity}
                </p>
              </div>
              <p className="font-medium text-stone-900">{formatINR(item.line_total)}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="mb-6 grid gap-6 sm:grid-cols-2">
        <div className="rounded-2xl border border-stone-200 p-5">
          <h2 className="mb-2 text-sm font-semibold text-stone-900">Shipping Address</h2>
          <p className="text-sm text-stone-600">
            {order.full_name}
            <br />
            {order.address_line1}
            {order.address_line2 ? `, ${order.address_line2}` : ""}
            <br />
            {order.city}, {order.state} {order.pincode}
            <br />
            {order.mobile}
          </p>
        </div>
        <div className="rounded-2xl border border-stone-200 p-5">
          <h2 className="mb-2 text-sm font-semibold text-stone-900">Payment</h2>
          <p className="text-sm text-stone-600">Method: {paymentMethodLabel(order.payment_method)}</p>
          <p className="text-sm text-stone-600 capitalize">Status: {order.payment_status}</p>
          <div className="mt-3 space-y-1 border-t border-stone-200 pt-3 text-sm">
            <div className="flex justify-between">
              <span>Subtotal</span>
              <span>{formatINR(order.subtotal)}</span>
            </div>
            {Number(order.discount_amount) > 0 && (
              <div className="flex justify-between text-emerald-700">
                <span>Coupon{order.coupon_code ? ` (${order.coupon_code})` : ""}</span>
                <span>− {formatINR(Number(order.discount_amount))}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span>Shipping</span>
              <span>{formatINR(order.shipping_fee)}</span>
            </div>
            <div className="flex justify-between font-semibold">
              <span>Total</span>
              <span>{formatINR(order.total)}</span>
            </div>
          </div>
        </div>
      </div>

      {order.status === "cancelled" && (
        <div className="mb-6 rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800">
          <p className="font-semibold">This order has been cancelled.</p>
          {order.payment_status === "paid" && (
            <p className="mt-1">We received your payment. We process refunds to the original payment method within one working week of cancellation.</p>
          )}
        </div>
      )}

      {CUSTOMER_CANCELLABLE.includes(order.status) && (
        <div className="mb-6 rounded-2xl border border-stone-200 p-5">
          <h2 className="mb-1 text-sm font-semibold text-stone-900">Need to cancel?</h2>
          <p className="mb-3 text-xs text-stone-500">You can cancel this order any time before it is shipped.</p>
          <button
            onClick={handleCancel}
            disabled={cancelling}
            className="rounded-full border border-rose-300 px-4 py-2 text-sm font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-50"
          >
            {cancelling ? "Cancelling…" : "Cancel order"}
          </button>
        </div>
      )}

      {(order.status === "delivered" || order.status === "cancelled") && order.items?.some((i) => i.variant_id) && (
        <div className="mb-6 rounded-2xl border border-stone-200 p-5">
          <h2 className="mb-1 text-sm font-semibold text-stone-900">{order.status === "delivered" ? "Loved it?" : "Still want these?"}</h2>
          <p className="mb-3 text-xs text-stone-500">Add the same items to your cart again. Prices and stock are checked again.</p>
          <button onClick={handleBuyAgain} disabled={rebuying} className="rounded-full bg-rose-900 px-5 py-2 text-sm font-semibold text-white hover:bg-rose-800 disabled:opacity-50">
            {rebuying ? "Adding…" : "Buy again"}
          </button>
        </div>
      )}

      <RazorpayPaymentCard order={order} onPaid={refetch} />
      <UpiPaymentCard order={order} onSubmitted={refetch} />
    </div>
  );
}
