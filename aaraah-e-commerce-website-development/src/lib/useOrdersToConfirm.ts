import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

/**
 * How many orders are waiting for the admin to confirm (status "pending", leaving out online orders that
 * have not been paid yet: those confirm themselves). Refreshes every minute while the tab is open.
 */
export function useOrdersToConfirm(enabled: boolean, refreshKey: string): number {
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    async function load() {
      if (document.visibilityState !== "visible") return;
      const { data, error } = await supabase.from("orders").select("payment_status, payment_method").eq("status", "pending").limit(200);
      if (!alive || error || !data) return;
      const rows = data as { payment_status: string; payment_method: string }[];
      setCount(rows.filter((r) => !(r.payment_method === "razorpay" && r.payment_status !== "paid")).length);
    }
    void load();
    const t = setInterval(() => void load(), 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [enabled, refreshKey]);

  return count;
}
