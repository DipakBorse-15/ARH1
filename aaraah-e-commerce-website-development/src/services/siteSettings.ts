import { supabase } from "@/lib/supabase";
import type { SiteSettings } from "@/types";

export async function fetchSiteSettings(): Promise<SiteSettings | null> {
  const { data, error } = await supabase.from("site_settings").select("*").eq("id", true).maybeSingle();
  if (error) throw error;
  return data as SiteSettings | null;
}

export async function updateSiteSettings(patch: Partial<SiteSettings>, expected: Partial<SiteSettings> = {}) {
  let query = supabase.from("site_settings").update(patch).eq("id", true);
  for (const [key, value] of Object.entries(expected)) {
    if (value === undefined) continue;
    query = value === null ? query.is(key, null) : query.eq(key, value);
  }
  const { data, error } = await query.select().maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Settings changed elsewhere. Reload the editor before saving again.");
  return data as SiteSettings;
}
