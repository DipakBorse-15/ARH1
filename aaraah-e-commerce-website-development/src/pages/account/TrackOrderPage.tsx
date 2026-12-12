import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { SEO } from "@/components/ui/SEO";
import { AccountNav } from "@/components/account/AccountNav";
import { ErrorState, LoadingState } from "@/components/ui/States";
import { supabase } from "@/lib/supabase";
import type { Order } from "@/types";

type Shipment = Pick<Order,"id"|"order_number"|"status"|"courier_name"|"tracking_number"|"tracking_url"|"created_at">;
const limit = 15;

export default function TrackOrderPage() {
  const {user} = useAuth();
  return user ? <Shipments key={user.id} userId={user.id} /> : null;
}

function Shipments({userId}: { userId:string }) {
  const [orders,setOrders] = useState<Shipment[]>([]);
  const [page,setPage] = useState(0);
  const [attempt,setAttempt] = useState(0);
  const [query,setQuery] = useState("");
  const [status,setStatus] = useState<"loading"|"ready"|"error">("loading");
  useEffect(() => {
    let active = true;
    setStatus("loading");
    async function load() {
      let request = supabase.from("orders")
        .select("id,order_number,status,courier_name,tracking_number,tracking_url,created_at")
        .eq("user_id",userId);
      if (query) request = request.eq("order_number",query);
      const { data,error } = await request.order("created_at",{ascending:false})
        .order("id",{ascending:false}).range(page*limit,(page+1)*limit);
      if (error) throw error;
      if (active) { setOrders(data as Shipment[]); setStatus("ready"); }
    }
    load().catch(() => { if (active) setStatus("error"); });
    return () => { active = false; };
  }, [userId,page,query,attempt]);
  return <div className="mx-auto max-w-3xl px-4 py-8">
    <SEO title="Track order" canonicalPath="/track-order" />
    <AccountNav />
    <h1 className="font-serif text-3xl">Track order</h1>
    <p className="my-2 text-sm">Choose a recent order or enter the full order number from your confirmation.</p>
    <form className="my-5 flex flex-wrap gap-2" onSubmit={e => {
      e.preventDefault();
      setPage(0);
      setQuery(String(new FormData(e.currentTarget).get("number") || "").trim());
      setAttempt(a=>a+1);
    }}>
      <input key={query} name="number" defaultValue={query} maxLength={80} placeholder="Order number" aria-label="Order number" className="min-w-0 flex-1 rounded-full border px-4 py-2"/>
      <button className="rounded-full bg-rose-900 px-5 py-2 text-white">Track</button>
      {query && <button type="button" onClick={()=>{setQuery("");setPage(0);}} className="underline">Recent orders</button>}
    </form>
    {status === "loading" ? <LoadingState label="Checking orders…" /> :
      status === "error" ? <ErrorState message="Unable to load orders." onRetry={()=>setAttempt(a=>a+1)} /> :
      <div className="space-y-4" aria-live="polite">
        {!orders.length && <p>{query ? "No matching order in this account." : "No orders found."} <Link to="/contact" className="underline">Contact us</Link></p>}
        {orders.slice(0,limit).map(order => {
          const shipped = order.status === "shipped" || order.status === "delivered";
          return <article key={order.id} className="space-y-2 break-words rounded-xl border p-4 text-sm">
            <h2 className="font-semibold">{order.order_number} · {new Date(order.created_at).toLocaleDateString("en-IN")}</h2>
            <p className="capitalize text-rose-900">{order.status}</p>
            {shipped && <p>{order.courier_name} {order.tracking_number || (!order.tracking_url && "Tracking details not available yet.")}</p>}
            {shipped && order.tracking_url && /^https?:\/\//i.test(order.tracking_url) &&
              <a className="mr-5 underline" target="_blank" rel="noopener noreferrer" href={order.tracking_url}>Track shipment</a>}
            <Link className="underline" to={"/account/orders/"+order.id}>Order details</Link>
          </article>;
        })}
        {page > 0 && <button className="mr-5 underline" onClick={()=>setPage(page-1)}>Newer orders</button>}
        {orders.length > limit && <button className="underline" onClick={()=>setPage(page+1)}>Older orders</button>}
      </div>}
  </div>;
}
