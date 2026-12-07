import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { SEO } from "@/components/ui/SEO";
import { AccountNav } from "@/components/account/AccountNav";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/contexts/ToastContext";
import { supabase, friendlyError } from "@/lib/supabase";
import { normalizeMobile } from "@/lib/validators";

import { fetchProductBySlug } from "@/services/products";

export default function AccountPage() {
  const { user, profile, refreshProfile, signOut } = useAuth();
  const { show } = useToast();
  const [fullName, setFullName] = useState(profile?.full_name || "");
  const [mobile, setMobile] = useState(profile?.mobile || "");
  const [saving, setSaving] = useState(false);
  const [searchParams] = useSearchParams();
  const justVerified = searchParams.get("verified") === "1";

  const navigate = useNavigate();
  useEffect(() => {
    if (!user || !justVerified || searchParams.get("resume") !== "checkout") return;
    const slug = searchParams.get("product");
    if (!slug) {
      navigate("/checkout", { replace: true });
      return;
    }
    let current = true;
    const sku = searchParams.get("sku");
    const quantity = Number(searchParams.get("quantity"));
    const fallback = "/products/" + encodeURIComponent(slug) + "?variant=" + encodeURIComponent(sku || "");
    async function resume(productSlug: string) {
      try {
        const product = await fetchProductBySlug(productSlug);
        if (!current) return;
        const variant = product?.variants.find((v) => v.active && v.sku === sku);
        if (variant?.is_available && Number.isInteger(quantity) && quantity >= 1 && quantity <= Math.min(20, variant.stock_quantity)) {
          navigate("/checkout", { replace: true, state: { directItem: { product, variant, variant_id: variant.id, quantity } } });
          return;
        }
      } catch {
        if (!current) return;
      }
      show("Please review this product before continuing to checkout.", "info");
      navigate(fallback, { replace: true });
    }
    void resume(slug);
    return () => { current = false; };
  }, [user, justVerified, searchParams, navigate, show]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!profile) return;
    const cleanMobile = mobile.trim() ? normalizeMobile(mobile) : "";
    if (cleanMobile === null) {
      show("Enter a valid 10-digit mobile number.", "error");
      return;
    }
    setSaving(true);
    try {
      const { error } = await supabase.from("profiles").update({ full_name: fullName.trim(), mobile: cleanMobile }).eq("id", profile.id);
      if (error) throw error;
      setMobile(cleanMobile);
      await refreshProfile();
      show("Profile updated", "success");
    } catch (err) {
      show(friendlyError(err), "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
      <SEO title="My Account" canonicalPath="/account" />
      <h1 className="mb-4 font-serif text-3xl font-semibold text-stone-900">My Account</h1>
      {justVerified && (
        <p className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
          Your email is verified — welcome to AARAAH! You are signed in.
        </p>
      )}
      <AccountNav />

      <form onSubmit={handleSave} className="max-w-md space-y-4 rounded-2xl border border-stone-200 p-6">
        <div>
          <label className="mb-1 block text-xs font-medium text-stone-600">Email</label>
          <input disabled value={user?.email || ""} className="w-full rounded-lg border border-stone-200 bg-stone-50 px-3 py-2 text-sm text-stone-500" />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-stone-600">Full Name</label>
          <input
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm focus:border-rose-900 focus:outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-stone-600">Mobile</label>
          <input
            value={mobile}
            onChange={(e) => setMobile(e.target.value)}
            className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm focus:border-rose-900 focus:outline-none"
          />
        </div>
        <button
          type="submit"
          disabled={saving}
          className="rounded-full bg-rose-900 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-rose-800 disabled:opacity-50"
        >
          {saving ? "Saving…" : "Save changes"}
        </button>
      </form>

      <button onClick={() => signOut()} className="mt-6 text-sm font-medium text-rose-700 hover:underline">
        Sign out
      </button>
    </div>
  );
}
