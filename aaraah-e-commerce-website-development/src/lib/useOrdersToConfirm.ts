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
      const { count: total, error } = await supabase.from("orders").select("id", { count: "exact", head: true })
        .eq("status", "pending").or("payment_method.neq.razorpay,payment_status.eq.paid");
      if (!alive || error || total == null) return;
      setCount(total);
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
