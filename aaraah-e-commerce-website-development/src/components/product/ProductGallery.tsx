import { thumbUrl } from "@/lib/thumb";
import { useEffect, useState } from "react";
import type { ProductImage } from "@/types";
import { displayPhoto, imgSrc } from "@/lib/imgProxy";

export function ProductGallery({ images, alt }: { images: ProductImage[]; alt: string }) {
  const [active, setActive] = useState(0);

  useEffect(() => setActive(0), [images]);

  if (!images.length) {
    return <div className="flex aspect-[3/4] items-center justify-center rounded-2xl bg-stone-100 text-stone-600">No Image</div>;
  }

  const current = images[Math.min(active, images.length - 1)];

  return (
    <div className="flex min-w-0 max-w-full flex-col-reverse gap-3 md:flex-row">
      <div className="flex max-w-full gap-2 overflow-x-auto md:flex-col md:overflow-visible">
        {images.map((img, idx) => (
          <button
            key={img.id}
            type="button"
            aria-pressed={idx === active}
            onClick={() => setActive(idx)}
            aria-label={`View image ${idx + 1}`}
            className={`aspect-[3/4] w-14 flex-shrink-0 overflow-hidden rounded-lg border-2 bg-stone-100 ${
              idx === active ? "border-rose-900" : "border-transparent"
            }`}
          >
            <img src={thumbUrl(img, 144)} width={56} height={75} alt="" className="h-full w-full object-contain" loading={idx < 5 ? "eager" : "lazy"} fetchPriority="low" />
          </button>
        ))}
      </div>
      <div className="min-w-0 flex-1 overflow-hidden rounded-2xl bg-stone-100">
        {/* Keep the first photo visible as soon as it decodes. */}
        <picture key={current.id}>
          <source media="(max-width: 767px)" srcSet={displayPhoto(current.url, 720)} />
          <img
            src={imgSrc(current.url)}
            loading="eager"
            fetchPriority="high"
            width={600}
            height={800}
            alt={current.alt_text || alt}
            className={`aspect-[3/4] h-auto w-full object-cover ${active ? "animate-fade-in" : ""}`}
          />
        </picture>
      </div>
    </div>
  );
}
