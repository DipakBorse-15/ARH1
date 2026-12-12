import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useSiteSettings } from "@/contexts/SiteSettingsContext";
import type { HeroSlide } from "@/types";
import { useStoreNavigation } from "@/hooks/useNavCategories";
import { displayPhoto, imgSrc } from "@/lib/imgProxy";

const SLIDE_MS = 700;

/** True once the carousel has moved at least once since the page was loaded (survives going to another page and back). */
let carouselHasMoved = false;

const SLIDE_CSS = `
@keyframes hero-in-r{from{transform:translateX(100%)}to{transform:translateX(0)}}
@keyframes hero-out-l{from{transform:translateX(0)}to{transform:translateX(-100%)}}
@keyframes hero-in-l{from{transform:translateX(-100%)}to{transform:translateX(0)}}
@keyframes hero-out-r{from{transform:translateX(0)}to{transform:translateX(100%)}}
.hero-in-r{animation:hero-in-r ${SLIDE_MS}ms cubic-bezier(.65,0,.35,1) both}
.hero-out-l{animation:hero-out-l ${SLIDE_MS}ms cubic-bezier(.65,0,.35,1) both}
.hero-in-l{animation:hero-in-l ${SLIDE_MS}ms cubic-bezier(.65,0,.35,1) both}
.hero-out-r{animation:hero-out-r ${SLIDE_MS}ms cubic-bezier(.65,0,.35,1) both}
@media (prefers-reduced-motion: reduce){.hero-in-r,.hero-out-l,.hero-in-l,.hero-out-r{animation:none}}
`;

/** Auto-rotating banner carousel. Slide 1 is always the built-in AARAAH banner;
 *  the banners uploaded from the admin panel follow as slide 2, 3, ... */
export function HeroCarousel({ slides }: { slides: HeroSlide[] }) {
  const { settings } = useSiteSettings();
  const logo = settings?.logo_url;
  const {nav} = useStoreNavigation();
  const sarees = nav.categories.find(c=>c.slug==="sarees" || c.slug==="saree");
  const arrivals = nav.collections.find(c=>c.slug==="new-arrival");
  const {pathname} = useLocation();
  const current = nav.categories.find(c=>c.to===pathname);
  const jewellery = nav.jewellery.length ? {to:nav.jewellery.find(c=>c.to.endsWith("/all"))?.to || "/sitemap#jewellery"} : undefined;
  const secondary = current ? undefined : arrivals || jewellery;
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(() => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [leaving, setLeaving] = useState<number | null>(null); // slide that is sliding out
  const [dir, setDir] = useState<1 | -1>(1); // 1 = next (slides to the left), -1 = previous
  const [cycled, setCycled] = useState(carouselHasMoved); // true once the carousel has moved at least once
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const total = slides.length + 1; // +1 = the built-in default banner (always first)
  const active = index % total;

  // The default banner stays 5 s only the first time the page loads. After that every slide
  // (including the default one) stays the seconds set in Admin → Home Editor → Banners.
  const adminSeconds = Math.min(60, Math.max(2, Number(settings?.hero_slide_seconds) || 5));
  const delay = !cycled ? 5000 : adminSeconds * 1000;

  function go(next: number, direction: 1 | -1) {
    if (next === active) return;
    setDir(direction);
    setLeaving(active);
    setIndex(next);
    carouselHasMoved = true;
    setCycled(true);
    if (leaveTimer.current) clearTimeout(leaveTimer.current);
    leaveTimer.current = setTimeout(() => setLeaving(null), SLIDE_MS);
  }

  useEffect(() => {
    if (total <= 1 || paused || hovered || focused) return;
    const t = setTimeout(() => go((active + 1) % total, 1), delay);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, total, delay, paused, hovered, focused]);

  useEffect(() => () => {
    if (leaveTimer.current) clearTimeout(leaveTimer.current);
  }, []);

  /** Slide animation class for a slide: the new one comes in, the old one goes out. */
  function slideClass(i: number): string {
    if (i === active) return leaving !== null ? (dir === 1 ? "hero-in-r" : "hero-in-l") : "";
    if (i === leaving) return dir === 1 ? "hero-out-l" : "hero-out-r";
    return "invisible";
  }

  return (
    <section className="relative overflow-hidden bg-amber-50 text-white" aria-label="Featured collections"
      onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false); }}>
      {/* All slides share one grid cell so the banner never changes height while rotating.
          Web: centred frame, 74.8% of the screen wide (max 1418px, so zooming out does not stretch it). Phones: full width. */}
      <style>{SLIDE_CSS}</style>
      <div className={"@container relative mx-auto grid aspect-[1.988] w-full overflow-hidden sm:w-[74.8%] sm:max-w-[1418px] "+(slides.length?"max-sm:mb-11":"")}>
        {/* Slide 1 — default banner */}
        <div
          aria-hidden={active !== 0}
          inert={active !== 0}
          className={`col-start-1 row-start-1 bg-gradient-to-br from-rose-950 via-rose-900 to-amber-800 ${slideClass(0)}`}
        >
          <div className="mx-auto grid h-full max-w-7xl grid-cols-[1.35fr_1fr] items-center gap-[2cqw] px-[4cqw] py-[3cqw] sm:content-center sm:gap-4 sm:px-12 sm:py-3 md:grid-cols-[1.1fr_1fr] lg:gap-8 lg:px-14 lg:py-8">
            <div className="flex flex-col justify-center gap-[1.4cqw] sm:gap-3 2xl:gap-5">
              <span className="w-fit rounded-full bg-white/10 px-[2cqw] py-[0.6cqw] text-[clamp(9px,2.5cqw,13px)] font-medium tracking-wide sm:px-3 sm:py-1 sm:text-xs">
                {jewellery ? "Ethnic Wear & Jewellery" : "Handpicked Indian Ethnic Wear"}
              </span>
              <h2 className="font-serif [overflow-wrap:anywhere] text-[4.6cqw] font-bold leading-tight sm:text-xl md:text-2xl lg:text-[clamp(28px,3.12cqw,42px)]">
                {current && current.name.length <= 30 ? current.name : "Drape yourself in timeless Indian elegance"}
              </h2>
              <p className="max-w-md text-[clamp(11px,3cqw,16px)] leading-snug text-rose-50/90 sm:text-sm sm:leading-normal 2xl:text-base">
                {current ? "Styles for everyday moments and festive celebrations." : <><span className="hidden md:inline">Discover sarees, kurties, lehengas, dupattas and more, crafted for celebrations and everyday grace.</span><span className="md:hidden">For celebrations and everyday grace.</span></>}
              </p>
              <div className="flex flex-wrap gap-[1.6cqw] sm:gap-3">
                <Link to={current ? current.to+"/all" : sarees?.to || "/search"} className="rounded-full bg-white px-[2cqw] py-[1.7cqw] text-[clamp(10px,2.8cqw,14px)] font-semibold text-rose-900 shadow-lg sm:px-4 sm:py-2 sm:text-xs xl:px-5 xl:text-sm 2xl:px-6 2xl:py-3">
                  {current ? "View all" : sarees ? "Shop Sarees" : "Shop all"}
                </Link>
                <Link to={secondary?.to || "/sitemap"} className="rounded-full border border-white/60 px-[2cqw] py-[1.7cqw] text-[clamp(10px,2.8cqw,14px)] font-semibold sm:px-4 sm:py-2 sm:text-xs xl:px-5 xl:text-sm 2xl:px-6 2xl:py-3">
                  {secondary ? secondary===jewellery ? "Jewellery" : "New Arrivals" : "Explore"}
                </Link>
              </div>
            </div>
            <div className="flex min-w-0 items-center justify-center">
              {logo ? (
                <div
                  className="flex h-[27cqw] w-[27cqw] sm:h-[clamp(200px,22vw,420px)] sm:w-[clamp(200px,22vw,420px)] items-center justify-center rounded-full bg-amber-50 shadow-2xl shadow-black/30"
                >
                  <img
                    src={displayPhoto(logo, 400)}
                    alt={settings?.site_name || "AARAAH"}
                    fetchPriority="high"
                    decoding="async"
                    className="h-[86%] w-[86%] object-contain mix-blend-multiply"
                  />
                </div>
              ) : (
                <div className="h-[27cqw] w-[27cqw] sm:h-[clamp(200px,22vw,420px)] sm:w-[clamp(200px,22vw,420px)] rounded-full bg-white/10" />
              )}
            </div>
          </div>
        </div>

        {/* Slides 2.. — banners uploaded from the admin panel (only the visible one loads its image) */}
        {slides.map((slide, i) => {
          const isShown = active === i + 1 || leaving === i + 1;
          return (
            <div
              key={slide.id}
              aria-hidden={active !== i + 1}
              inert={active !== i + 1}
              className={`relative col-start-1 row-start-1 bg-stone-900 ${slideClass(i + 1)}`}
            >
              {isShown && (
                <>
                  <picture>
                    {slide.mobile_image && <source media="(max-width: 639px)" srcSet={imgSrc(slide.mobile_image)} />}
                    <img src={imgSrc(slide.image)} alt={slide.title || "AARAAH banner"} className={`absolute inset-0 h-full w-full ${slide.mobile_image ? "object-contain sm:object-cover" : "object-cover"}`} />
                  </picture>
                  {(slide.title || slide.subtitle || (slide.cta_text && slide.cta_link)) && (
                    <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-black/10 to-transparent" />
                  )}
                  {(slide.title || slide.subtitle || (slide.cta_text && slide.cta_link)) && (
                    <div className="absolute inset-x-0 bottom-0 p-[3cqw] sm:p-10">
                      <div className="mx-auto max-w-7xl">
                        {slide.title && <h2 className="font-serif text-[4.4cqw] font-bold leading-tight sm:text-4xl">{slide.title}</h2>}
                        {slide.subtitle && <p className="mt-[0.4cqw] max-w-md text-[2.4cqw] text-white/90 sm:mt-1 sm:text-base">{slide.subtitle}</p>}
                        {slide.cta_text && slide.cta_link && (
                          <Link
                            to={slide.cta_link}
                            className="mt-[1.6cqw] inline-block rounded-full bg-white px-[3.4cqw] py-[1.2cqw] text-[clamp(11px,3cqw,16px)] font-semibold text-rose-900 shadow-lg sm:mt-4 sm:px-6 sm:py-2.5 sm:text-sm"
                          >
                            {slide.cta_text}
                          </Link>
                        )}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          );
        })}

      </div>
        {slides.length > 0 && (
          <div className="absolute inset-x-0 bottom-0 h-11 bg-rose-950 sm:inset-0 sm:mx-auto sm:h-auto sm:w-[74.8%] sm:max-w-[1418px] sm:bg-transparent pointer-events-none [&_button]:pointer-events-auto">
            <button type="button" onClick={() => setPaused((p) => !p)}
              aria-label={paused ? "Resume automatic slide rotation" : "Pause automatic slide rotation"}
              className="absolute right-2 top-2 max-sm:top-0 max-sm:right-11 z-10 flex min-h-11 min-w-11 items-center justify-center rounded-full bg-stone-900/80 px-3 text-xs font-semibold text-white">
              {paused ? "Play" : "Pause"}
            </button>
            <button
              type="button"
              onClick={() => go((active - 1 + total) % total, -1)}
              aria-label="Previous slide"
              className="absolute left-2 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full bg-white/80 text-stone-900 hover:bg-white sm:left-3 sm:h-auto sm:w-auto sm:p-2"
            >
              ‹
            </button>
            <button
              type="button"
              onClick={() => go((active + 1) % total, 1)}
              aria-label="Next slide"
              className="absolute right-2 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full bg-white/80 text-stone-900 hover:bg-white sm:right-3 sm:h-auto sm:w-auto sm:p-2"
            >
              ›
            </button>
            <div className="absolute bottom-0 sm:bottom-2 left-1/2 max-sm:left-[40%] max-sm:max-w-[44%] max-sm:overflow-x-auto flex -translate-x-1/2">
              {Array.from({ length: total }, (_, i) => (
                <button
                  key={i}
                  type="button"
                  aria-label={`Go to slide ${i + 1}`}
                  onClick={() => go(i, i > active ? 1 : -1)}
                  className="flex h-11 w-11 min-w-6 items-center justify-center"
                >
                  {/* Fixed-size button; only the dot inside is stretched (transform), so the other dots never move sideways. */}
                  <span
                    className={`block h-1.5 w-4 origin-center rounded-full transition-[transform,background-color] duration-300 ${i === active ? "scale-x-100 bg-white" : "scale-x-[0.3] bg-white/50"}`}
                  />
                </button>
              ))}
            </div>
          </div>
        )}
    </section>
  );
}
