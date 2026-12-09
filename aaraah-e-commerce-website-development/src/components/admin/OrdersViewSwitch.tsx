import { adminOrdersHref, rememberOrdersView, type OrdersView } from "@/lib/adminOrdersView";
import { Link, useSearchParams } from "react-router-dom";

/** Board / List switch for the laptop Orders page. Keeps the search text when switching. */
export function OrdersViewSwitch({ current }: { current: OrdersView }) {
  const [sp] = useSearchParams();
  const q = sp.get("q") || "";
  const cls = (on: boolean) => `rounded-full px-4 py-1.5 text-sm font-medium ${on ? "bg-rose-900 text-white" : "text-stone-600 hover:bg-stone-100"}`;
  return (
    <div className="inline-flex rounded-full border border-stone-300 bg-white p-0.5">
      <Link to={adminOrdersHref("board", q)} onClick={() => rememberOrdersView("board")} aria-current={current === "board" ? "page" : undefined} className={cls(current === "board")}>
        Board
      </Link>
      <Link to={adminOrdersHref("list", q)} onClick={() => rememberOrdersView("list")} aria-current={current === "list" ? "page" : undefined} className={cls(current === "list")}>
        List
      </Link>
    </div>
  );
}
