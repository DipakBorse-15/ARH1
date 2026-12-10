export function StoreProductLink({ slug, sku, active }: { slug?: string | null; sku?: string; active?: boolean }) {
  if (!slug || !active) return <span className="text-xs text-stone-500">Not published</span>;
  const query = sku ? `?variant=${encodeURIComponent(sku)}` : "";
  return (
    <a href={`https://aaraah.in/products/${encodeURIComponent(slug)}${query}`} target="_blank" rel="noopener noreferrer" className="inline-block px-2 py-1 text-xs font-semibold text-rose-900 underline">
      View on AARAAH
    </a>
  );
}
