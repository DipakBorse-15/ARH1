import { createContext, useContext, useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { fetchCategories } from "@/services/categories";
import { loadCardFeed } from "@/services/products";
import { fetchCollections } from "@/services/collections";
import { buildNavigation, type StoreNavigation } from "@/lib/storeNavigation";

const empty: StoreNavigation = { menuCategories:[],categories: [], collections: [], jewellery: [], fabrics: [], occasions: [] };
type State = { nav: StoreNavigation; loading: boolean; failed: boolean; retry: () => void };
export const NavigationContext = createContext<State>({ nav: empty, loading: true, failed: false, retry: () => {} });
export const useStoreNavigation = () => useContext(NavigationContext);

// One snapshot for header, footer, home and sitemap. Navigation rechecks the
// snapshot after the same two-minute interval as the product feed.
let snapshot: { at: number; nav: StoreNavigation } | undefined;
let pending: Promise<StoreNavigation> | undefined;
function readNavigation() {
  if (snapshot && Date.now() - snapshot.at < 120000) return Promise.resolve(snapshot.nav);
  return (pending ??= Promise.all([fetchCategories(), fetchCollections(), loadCardFeed()])
    .then(([cats, cols, products]) => {
      const nav = buildNavigation(cats, cols, products);
      snapshot = { at: Date.now(), nav };
      return nav;
    })
    .finally(() => {
      pending = undefined;
    }));
}

export function useNavigationSource(): State {
  const { pathname } = useLocation();
  const [nav, setNav] = useState(snapshot?.nav);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    readNavigation()
      .then((data) => {
        if (active) {
          setNav(data);
          setFailed(false);
        }
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [pathname, attempt]);
  return {
    nav: nav ?? empty,
    loading: !nav && !failed,
    failed,
    retry: () => {
      setFailed(false);
      setAttempt((n) => n + 1);
    },
  };
}
