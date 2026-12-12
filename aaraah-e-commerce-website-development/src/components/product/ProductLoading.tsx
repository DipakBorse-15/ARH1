import { useParams, useSearchParams } from "react-router-dom";
import { LoadingState } from "@/components/ui/States";

export function ProductLoading() {
  const { slug } = useParams();
  const [params] = useSearchParams();
  const sku = params.get("variant");
  const cover = Array.from(document.querySelectorAll<HTMLLinkElement>("link[data-product-cover]"))
    .find(link => !link.media || window.matchMedia(link.media).matches);
  const src = cover?.getAttribute("href");
  // A previous route's HTML may still be present during client-side navigation.
  if (!cover || cover.dataset.design !== slug || (sku && cover.dataset.variant !== sku) || !src?.startsWith("/img/")) {
    return <LoadingState label="Loading product…" />;
  }
  return (
    <div className="mx-auto w-full max-w-7xl overflow-x-clip px-4 py-8 sm:px-6" role="status">
      <span className="sr-only">Loading product…</span>
      <div className="grid grid-cols-1 items-start gap-8 md:grid-cols-2 md:gap-10">
        <div className="flex min-w-0 flex-col-reverse gap-3 md:flex-row">
          <div className="aspect-[3/4] w-14 shrink-0" />
          <div className="min-w-0 flex-1 overflow-hidden rounded-2xl">
            <img width={600} height={800} src={src} alt="" loading="eager" fetchPriority="high" className="aspect-[3/4] w-full object-cover" />
          </div>
        </div>
      </div>
    </div>
  );
}
