import { useLayoutEffect } from "react";
import { useLocation } from "react-router-dom";

/**
 * React Router doesn't reset scroll position on navigation (unlike a normal
 * multi-page site). Without this, clicking a product or "Buy Now" lands the
 * new page wherever the previous page happened to be scrolled to.
 */
export function ScrollToTop() {
  const { pathname, key, state } = useLocation();
  const cardNavigation = state?.fromProductCard ? key : null;

  useLayoutEffect(() => {
    if (cardNavigation) window.scrollTo({ top: 0, behavior: "instant" });
  }, [cardNavigation]);

  useLayoutEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [pathname]);

  return null;
}
