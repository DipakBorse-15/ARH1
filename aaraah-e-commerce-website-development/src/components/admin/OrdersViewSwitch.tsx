import { Link, useSearchParams } from "react-router-dom";

/** Board / List switch for the laptop Orders page. Keeps the search text when switching. */
export function OrdersViewSwitch({ current }: { current: "board" | "list" }) {
  const [sp] = useSearchParams();
  const q = sp.get("q");
  const href = (view: "board" | "list") => {
    const p = new URLSearchParams();
    if (view === "list") p.set("view", "list");
    if (q) p.set("q", q);
    const s = p.toString();
    return `/admin/orders${s ? `?${s}` : ""}`;
  };
  const cls = (on: boolean) => `rounded-full px-4 py-1.5 text-sm font-medium ${on ? "bg-rose-900 text-white" : "text-stone-600 hover:bg-stone-100"}`;
  return (
    <div className="inline-flex rounded-full border border-stone-300 bg-white p-0.5">
      <Link to={href("board")} className={cls(current === "board")}>
        Board
      </Link>
      <Link to={href("list")} className={cls(current === "list")}>
        List
      </Link>
    </div>
  );
}
