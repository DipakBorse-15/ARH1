import { supabase } from "@/lib/supabase";
import type { Collection } from "@/types";

// The menu and the home tiles mount together. Share only in-flight reads.
let pending: Promise<Collection[]> | undefined;
export function fetchCollections(): Promise<Collection[]> {
  return pending ??= readCollections().finally(() => { pending = undefined; });
}

async function readCollections(): Promise<Collection[]> {
  // Ordered by the position set in Admin → Collections. If the 0023 SQL has not been run yet
  // (no sort_order column) fall back to A–Z so the storefront never breaks.
  const ordered = await supabase.from("collections").select("*").eq("active", true).order("sort_order").order("name").order("id");
  if (!ordered.error) return ordered.data as Collection[];
  const { data, error } = await supabase.from("collections").select("*").eq("active", true).order("name");
  if (error) throw error;
  return data as Collection[];
}

/** The current slug of a collection that used to have `oldSlug` as its web address (or null). */
export async function fetchSlugForOldCollectionSlug(oldSlug: string): Promise<string | null> {
  const { data, error } = await supabase.from("collections").select("slug").contains("old_slugs", [oldSlug]).eq("active", true).limit(1).maybeSingle();
  if (error) throw error;
  return data?.slug ?? null;
}

export async function fetchCollectionBySlug(slug: string): Promise<Collection | null> {
  const { data, error } = await supabase
    .from("collections")
    .select("*")
    .eq("slug", slug)
    .eq("active", true)
    .maybeSingle();
  if (error) throw error;
  return data as Collection | null;
}

// --- Admin ---
export async function fetchAllCollectionsAdmin(): Promise<Collection[]> {
  const ordered = await supabase.from("collections").select("*").order("sort_order").order("name").order("id");
  if (!ordered.error) return ordered.data as Collection[];
  const { data, error } = await supabase.from("collections").select("*").order("created_at", { ascending: false });
  if (error) throw error;
  return data as Collection[];
}

export async function upsertCollection(collection: Partial<Collection>) {
  const { id, name, slug, description, image, mobile_image, active, sort_order } = collection;
  const fields = { name, description, image, mobile_image, active };
  // Do not overwrite ordering or old slugs from a stale editor snapshot.
  const query = id
    ? supabase.from("collections").update(fields).eq("id", id)
    : supabase.from("collections").insert({ ...fields, slug, sort_order });
  const { data, error } = await query.select().single();
  if (error) throw error;
  return data as Collection;
}

/** All positions change together or none do. Reject a stale list. */
export async function reorderCollections(expected: string[], order: string[]) {
  const { error } = await supabase.rpc("admin_reorder_collections", { p_expected: expected, p_order: order });
  if (error) throw error;
}

/** How many products / colours are tagged with this collection. */
export async function countItemsInCollection(id: string): Promise<number> {
  const [p, v] = await Promise.all([
    supabase.from("products").select("id", { count: "exact", head: true }).eq("collection_id", id),
    supabase.from("product_variants").select("id", { count: "exact", head: true }).eq("collection_id", id),
  ]);
  if (p.error) throw p.error;
  if (v.error) throw v.error;
  return (p.count ?? 0) + (v.count ?? 0);
}

export async function deleteCollection(id: string) {
  const { error } = await supabase.from("collections").delete().eq("id", id);
  if (error) throw error;
}
