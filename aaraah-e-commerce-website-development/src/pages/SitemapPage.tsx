import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { SEO } from "@/components/ui/SEO";
import { ErrorState } from "@/components/ui/States";
import { fetchCategories } from "@/services/categories";
import { fetchCollections } from "@/services/collections";
import { loadCardFeed, variantCollectionId } from "@/services/products";
import { choices } from "@/lib/discovery";
import { categoryHref } from "@/lib/categoryLinks";

type Group = { title: string; id?: string; links: [string,string][] };
const help: Group[] = [
  {title:"My shopping", links:[["Cart","/cart"],["Wishlist","/account/wishlist"],["My orders","/account/orders"],["Track order","/track-order"]]},
  {title:"My account", links:[["Profile","/account"],["Saved addresses","/account/addresses"],["Sign in","/login"],["Register","/register"],["Forgot password","/forgot-password"]]},
  {title:"Customer care", links:[["Contact us","/contact"],["FAQs","/faq"],["Shipping","/shipping-policy"],["Cancellations, returns & refunds","/returns-and-refunds"]]},
  {title:"About AARAAH", links:[["About us","/about"],["Privacy policy","/privacy-policy"],["Terms & conditions","/terms-and-conditions"]]},
];

async function shopGroups(): Promise<Group[]> {
  const [products, categories, collections] = await Promise.all([loadCardFeed(), fetchCategories(), fetchCollections()]);
  const categoryIds = new Set<string>();
  const collectionIds = new Set<string>();
  const variants = products.flatMap(p => p.active ? p.variants.filter(v => {
    if (!v.active || !v.is_available || v.stock_quantity <= 0) return false;
    if (p.category_id) categoryIds.add(p.category_id);
    const id = variantCollectionId(p,v);
    if (id) collectionIds.add(id);
    return true;
  }) : []);
  const by = (key: string, items: string[]): Group["links"] =>
    items.map(value => [value, "/search?" + new URLSearchParams({[key]:value,stock:"1"})]);
  return [
    {title:"Shop by category", links:categories.filter(c => categoryIds.has(c.id)).map(c => [c.name, categoryHref(c.slug)+"/all"])},
    {title:"Collections", links:collections.filter(c => collectionIds.has(c.id)).map(c => [c.name,"/collection/"+c.slug])},
    {title:"Shop by fabric", id:"fabric", links:by("fabric",choices(variants.map(v => v.fabric_type)))},
    {title:"Shop by occasion", id:"occasion", links:by("occasion",choices(variants.map(v => v.best_for)))},
  ];
}

export default function SitemapPage() {
  const [groups,setGroups] = useState<Group[]>();
  const [attempt,retry] = useState(0);
  const [failed,setFailed] = useState(false);
  const {hash} = useLocation();
  useEffect(() => {
    let active = true;
    setFailed(false);
    shopGroups().then(result => { if (active) setGroups(result); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [attempt]);
  useEffect(() => {
    if (groups && hash) document.getElementById(hash.slice(1))?.scrollIntoView();
  }, [groups,hash]);
  return <div className="mx-auto max-w-6xl px-5 py-10">
    <SEO title="Sitemap" description="Explore AARAAH by category, collection, fabric and occasion. Find orders, delivery information and customer care." canonicalPath="/sitemap" />
    <p className="text-xs uppercase tracking-[.25em] text-rose-900">AARAAH</p>
    <h1 className="mt-2 font-serif text-4xl">Sitemap</h1>
    <div className="my-6 flex flex-wrap gap-3 text-sm">
      <Link to="/" className="rounded-full border px-5 py-2">Home</Link>
      <Link to="/search" className="rounded-full bg-rose-900 px-5 py-2 text-white">Search all products</Link>
    </div>
    {failed ? <ErrorState message="Shopping links could not load." onRetry={() => retry(n=>n+1)} />
      : !groups ? <p role="status">Loading shopping links…</p>
      : !groups.some(g => g.links.length) && <p>New styles are coming soon.</p>}
    <nav aria-label="Sitemap" className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
      {[...(groups || []),...help].filter(g=>g.links.length).map(g =>
        <section key={g.title} id={g.id} className="scroll-mt-32 border-t border-rose-200 pt-4">
          <h2 className="mb-2 font-serif text-xl text-rose-950">{g.title}</h2>
          <ul>{g.links.map(([name,to]) => <li key={to}>
            <Link className="block break-words py-2 text-sm text-stone-700 hover:underline" to={to}>{name}</Link>
          </li>)}</ul>
        </section>)}
    </nav>
  </div>;
}
