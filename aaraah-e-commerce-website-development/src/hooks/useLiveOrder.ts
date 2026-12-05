import { useCallback, useEffect, useRef, useState } from "react";
import { fetchOrderById } from "@/services/orders";
import { friendlyError } from "@/lib/supabase";
import type { Order } from "@/types";

/** Keep the payment status fresh without polling hidden tabs or old cancelled orders forever. */
export function useLiveOrder(orderId: string | undefined) {
  const [order, setOrder] = useState<Order | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);
  const currentId = useRef(orderId);
  currentId.current = orderId;
  const currentOrder = useRef<Order | null>(null);
  const inflight = useRef<{ id: string; request: Promise<void> } | null>(null);

  const refetch = useCallback(async (reuseInFlight = false) => {
    if (!orderId) return;
    if (reuseInFlight && inflight.current?.id === orderId) return inflight.current.request;
    const version = ++latest.current;
    const valid = () => version === latest.current && currentId.current === orderId;
    const request = (async () => {
      try {
        const fresh = await fetchOrderById(orderId);
        if (!valid()) return;
        currentOrder.current = fresh;
        setOrder(fresh);
        setError(null);
      } catch (err) {
        if (valid() && currentOrder.current?.id !== orderId) setError(friendlyError(err));
      } finally {
        if (valid()) setLoading(false);
        if (latest.current === version) inflight.current = null;
      }
    })();
    inflight.current = { id: orderId, request };
    return request;
  }, [orderId]);

  useEffect(() => {
    currentOrder.current = null;
    setOrder(null);
    setError(null);
    setLoading(!!orderId);
    void refetch();
    return () => {
      latest.current++;
      inflight.current = null;
    };
  }, [orderId, refetch]);

  const displayed = order?.id === orderId ? order : null;
  const waiting = !!displayed && displayed.status !== "cancelled" &&
    (displayed.status === "pending" || ((displayed.payment_method === "upi" || displayed.payment_method === "razorpay") && displayed.payment_status === "pending"));
  const latePayment = !!displayed && displayed.status === "cancelled" &&
    displayed.payment_method === "razorpay" && displayed.payment_status === "pending";
  const createdAt = displayed?.created_at;

  useEffect(() => {
    if (!orderId) return;
    const onVisible = () => { if (document.visibilityState === "visible") void refetch(true); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [orderId, refetch]);

  useEffect(() => {
    if (!waiting && !latePayment) return;
    const startedAt = Date.now();
    let timer: ReturnType<typeof setTimeout>;
    const recentLatePayment = () => latePayment && !!createdAt && Date.now() - new Date(createdAt).getTime() < 2 * 60 * 60_000;
    const tick = () => {
      if (!waiting && !recentLatePayment()) return;
      if (document.visibilityState === "visible") void refetch(true);
      timer = setTimeout(tick, waiting && Date.now() - startedAt < 10 * 60_000 ? 8000 : 60_000);
    };
    timer = setTimeout(tick, waiting ? 8000 : 60_000);
    return () => clearTimeout(timer);
  }, [waiting, latePayment, createdAt, refetch]);

  return { order: displayed, loading: loading || (!!order && order.id !== orderId), error, refetch };
}
