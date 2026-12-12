import { useEffect } from "react";
import { Link, useLocation } from "react-router-dom";
import { SEO } from "@/components/ui/SEO";
import { ErrorState } from "@/components/ui/States";
import { useStoreNavigation } from "@/hooks/useNavCategories";
import { menuGroups } from "@/lib/storeNavigation";

type Group = { title: string; id?: string; links: [string, string][] };
const help: Group[] = [
  {
    title: "My shopping",
    links: [
      ["Cart", "/cart"],
      ["Wishlist", "/account/wishlist"],
      ["My orders", "/account/orders"],
      ["Track order", "/track-order"],
    ],
  },
  {
    title: "My account",
    links: [
      ["Profile", "/account"],
      ["Saved addresses", "/account/addresses"],
      ["Sign in", "/login"],
      ["Register", "/register"],
      ["Forgot password", "/forgot-password"],
    ],
  },
  {
    title: "Customer care",
    links: [
      ["Contact us", "/contact"],
      ["FAQs", "/faq"],
      ["Shipping", "/shipping-policy"],
      ["Cancellations, returns & refunds", "/returns-and-refunds"],
    ],
  },
  {
    title: "About AARAAH",
    links: [
      ["About us", "/about"],
      ["Privacy policy", "/privacy-policy"],
      ["Terms & conditions", "/terms-and-conditions"],
    ],
  },
];

export default function SitemapPage() {
  const { nav, loading, failed, retry } = useStoreNavigation();
  const groups: Group[] = menuGroups(nav).map((g) => ({
    id: g.id,
    title:
      g.id === "categories" ? "Shop by category" : ["fabric", "occasion"].includes(g.id) ? "Shop by " + g.id : g.name,
    links: g.links.map((link) => [link.name, link.to + (g.id === "categories" ? "/all" : "")]),
  }));
  const { hash } = useLocation();
  useEffect(() => {
    if (!loading && hash) document.getElementById(hash.slice(1))?.scrollIntoView();
  }, [loading, hash]);
  return (
    <div className="mx-auto max-w-6xl px-5 py-10">
      <SEO
        title="Sitemap"
        description="Explore AARAAH by category, collection, fabric and occasion. Find orders, delivery information and customer care."
        canonicalPath="/sitemap"
      />
      <p className="text-xs uppercase tracking-[.25em] text-rose-900">AARAAH</p>
      <h1 className="mt-2 font-serif text-4xl">Sitemap</h1>
      <div className="my-6 flex flex-wrap gap-3 text-sm">
        <Link to="/" className="rounded-full border px-5 py-2">
          Home
        </Link>
        <Link to="/search" className="rounded-full bg-rose-900 px-5 py-2 text-white">
          Search all products
        </Link>
      </div>
      {failed ? (
        <ErrorState message="Shopping links could not load." onRetry={retry} />
      ) : loading ? (
        <p role="status">Loading shopping links…</p>
      ) : (
        !groups.some((g) => g.links.length) && <p>New styles are coming soon.</p>
      )}
      <nav aria-label="Sitemap" className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
        {[...(groups || []), ...help]
          .filter((g) => g.links.length)
          .map((g) => (
            <section key={g.title} id={g.id} className="scroll-mt-32 border-t border-rose-200 pt-4">
              <h2 className="mb-2 font-serif text-xl text-rose-950">{g.title}</h2>
              <ul>
                {g.links.map(([name, to]) => (
                  <li key={to}>
                    <Link className="block break-words py-2 text-sm text-stone-700 hover:underline" to={to}>
                      {name}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
      </nav>
    </div>
  );
}
