import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { fetchSiteSettings } from "@/services/siteSettings";
import { applySiteFont } from "@/config/fonts";
import type { SiteSettings } from "@/types";

interface SiteSettingsContextValue {
  settings: SiteSettings | null;
  loading: boolean;
  refresh: () => void;
}

const FAVICON_KEY = "aaraah_favicon";
const SETTINGS_KEY = "aaraah_settings_v1";

/** Last settings this browser saw (public data only). Lets the logo and top bars show at once on a repeat visit. */
function readCachedSettings(): SiteSettings | null {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as SiteSettings) : null;
  } catch {
    return null;
  }
}

/** Browser-tab icon: use the uploaded site logo instead of the default lotus emoji. */
function applyFavicon(url: string) {
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) {
    link = document.createElement("link");
    link.rel = "icon";
    document.head.appendChild(link);
  }
  link.removeAttribute("type"); // the default one is declared as svg
  link.href = url;
}

const SiteSettingsContext = createContext<SiteSettingsContextValue | undefined>(undefined);

export function SiteSettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<SiteSettings | null>(() => readCachedSettings());
  const [loading, setLoading] = useState(true);

  const load = useCallback(() => {
    setLoading(true);
    fetchSiteSettings()
      .then((s) => {
        setSettings(s);
        try {
          if (s) localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
        } catch {
          /* private mode etc. — only the instant first paint is lost */
        }
        if (s?.font_family) applySiteFont(s.font_family);
        if (s?.logo_url) {
          applyFavicon(s.logo_url);
          try {
            localStorage.setItem(FAVICON_KEY, s.logo_url);
          } catch {
            /* private mode etc. — the icon just appears a moment later */
          }
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    // Show the remembered logo as the tab icon straight away, before settings arrive.
    try {
      const saved = localStorage.getItem(FAVICON_KEY);
      if (saved) applyFavicon(saved);
    } catch {
      /* ignore */
    }
    load();
  }, [load]);

  return (
    <SiteSettingsContext.Provider value={{ settings, loading, refresh: load }}>
      {children}
    </SiteSettingsContext.Provider>
  );
}

export function useSiteSettings() {
  const ctx = useContext(SiteSettingsContext);
  if (!ctx) throw new Error("useSiteSettings must be used within SiteSettingsProvider");
  return ctx;
}
