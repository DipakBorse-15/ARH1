import { supabase } from "@/lib/supabase";
import type { CartItem } from "@/types";

const CART_SELECT = `
  *,
  variant:product_variants(
    *,
    images:product_images(*),
    product:products(*, category:categories(active))
  )
`;

/**
 * Same rule as the create-order function: a colour can be bought only when the colour is active,
 * its design (parent product) is active and its category is not switched off (no category = fine).
 * Lines that fail it are not shown; they stay saved and come back if the item is switched on again.
 */
function isBuyableVariant(variant: CartItem["variant"]): boolean {
  type Parent = { active?: boolean; category_id?: string | null; category?: { active?: boolean } | null };
  const v = variant as (CartItem["variant"] & { product?: Parent | null }) | undefined;
  if (!v || v.active === false) return false;
  const parent = v.product;
  // The shop's read rules hide switched-off designs / categories from customers, so a missing parent,
  // or a category that is set but not returned, means "switched off" too.
  if (!parent || parent.active === false) return false;
  if (parent.category_id && (!parent.category || parent.category.active === false)) return false;
  return true;
}

export async function fetchCart(userId: string): Promise<CartItem[]> {
  const { data, error } = await supabase.from("cart_items").select(CART_SELECT).eq("user_id", userId).order("created_at");
  if (error) throw error;
  return ((data || []) as CartItem[]).filter((item) => isBuyableVariant(item.variant));
}

/** Most pieces of one item a customer can order at once (the order function enforces the same). */
export const MAX_PER_ITEM = 20;

/** A readable "can't add that many" reason (shown to the customer as it is). */
export class CartLimitError extends Error {}

/** Throws a readable CartLimitError when `inCart + quantity` is more than the stock / per-item cap allows. */
export function assertCartLimit(inCart: number, quantity: number, stock: number | null | undefined): void {
  if (!Number.isInteger(quantity) || quantity <= 0) throw new CartLimitError("Choose a valid quantity.");
  const limit = Math.min(MAX_PER_ITEM, Number(stock ?? 0));
  if (inCart + quantity > limit) {
    throw new CartLimitError(
      limit <= 0
        ? "Sorry, this item is out of stock."
        : inCart >= limit
          ? `You already have the maximum (${limit}) of this item in your cart.`
          : `Only ${limit} available — you already have ${inCart} in your cart.`
    );
  }
}

export async function fetchVariantStock(variantId: string): Promise<number | null> {
  const { data, error } = await supabase.from("product_variants").select("id,active,is_available,stock_quantity,product:products(active,category_id,category:categories(active))").eq("id", variantId).maybeSingle();
  if (error) throw error;
  const variant = data as unknown as CartItem["variant"];
  return variant && variant.is_available && isBuyableVariant(variant) ? Number(variant.stock_quantity) : 0;
}

/** Variants (with images + product) for the guest cart, by id. Missing ones are simply not returned. */
export async function fetchVariantsForCart(ids: string[]): Promise<NonNullable<CartItem["variant"]>[]> {
  if (!ids.length) return [];
  const { data, error } = await supabase
    .from("product_variants")
    .select("*, images:product_images(*), product:products(*, category:categories(active))")
    .in("id", ids)
    .eq("active", true);
  if (error) throw error;
  return ((data || []) as NonNullable<CartItem["variant"]>[]).filter(isBuyableVariant).map((v) => ({
    ...v,
    images: (v.images || []).slice().sort((a, b) => a.sort_order - b.sort_order),
  }));
}

export async function addToCart(userId: string, variantId: string, quantity: number): Promise<void> {
  const { data: existing, error: existingError } = await supabase
    .from("cart_items")
    .select("id, quantity")
    .eq("user_id", userId)
    .eq("variant_id", variantId)
    .maybeSingle();

  if (existingError) throw existingError;
  assertCartLimit(existing?.quantity ?? 0, quantity, await fetchVariantStock(variantId));

  if (existing) {
    const { error } = await supabase.from("cart_items").update({ quantity: existing.quantity + quantity }).eq("id", existing.id);
    if (error) throw error;
  } else {
    const { error } = await supabase.from("cart_items").insert({ user_id: userId, variant_id: variantId, quantity });
    if (error) throw error;
  }
}

export async function updateCartQuantity(cartItemId: string, quantity: number): Promise<void> {
  if (quantity <= 0) {
    await removeCartItem(cartItemId);
    return;
  }
  const { error } = await supabase.from("cart_items").update({ quantity }).eq("id", cartItemId);
  if (error) throw error;
}

export async function removeCartItem(cartItemId: string): Promise<void> {
  const { error } = await supabase.from("cart_items").delete().eq("id", cartItemId);
  if (error) throw error;
}

export async function clearCart(userId: string): Promise<void> {
  const { error } = await supabase.from("cart_items").delete().eq("user_id", userId);
  if (error) throw error;
}
