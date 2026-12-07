import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { SEO } from "@/components/ui/SEO";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { useAuth } from "@/contexts/AuthContext";
import { newPasswordError, NEW_PASSWORD_HINT } from "@/lib/authPolicy";
import { normalizeMobile } from "@/lib/validators";

export default function RegisterPage() {
  const { state } = useLocation();
  const { signUp } = useAuth();

  const [fullName, setFullName] = useState("");
  const [mobile, setMobile] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const policyError = newPasswordError(password);
    if (policyError) {
      setError(policyError);
      return;
    }
    const cleanMobile = normalizeMobile(mobile);
    if (!cleanMobile) {
      setError("Enter a valid 10-digit mobile number.");
      return;
    }
    setLoading(true);
    const checkout = state?.from === "/checkout" ? new URLSearchParams({ resume: "checkout" }) : undefined;
    const item = state?.directItem;
    if (checkout && item) {
      checkout.set("product", item.product.slug);
      checkout.set("sku", item.variant.sku);
      checkout.set("quantity", String(item.quantity));
    }
    const { error } = await signUp(email, password, fullName, cleanMobile, checkout);
    setLoading(false);
    if (error) {
      setError(error);
      return;
    }
    setSuccess(true);

  }

  return (
    <div className="mx-auto max-w-md px-4 py-16 sm:px-6">
      <SEO title="Create Account" canonicalPath="/register" />
      <h1 className="mb-6 text-center font-serif text-3xl font-semibold text-stone-900">Create your account</h1>
      {success ? (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6 text-center text-sm text-emerald-800">
          If registration can be completed for this email, check your inbox for a verification link. You can also sign in or reset your password.
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4 rounded-2xl border border-stone-200 p-6">
          {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
          <div>
            <label htmlFor="registerpage-full-name" className="mb-1 block text-xs font-medium text-stone-600">Full Name</label>
            <input id="registerpage-full-name"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm focus:border-rose-900 focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="registerpage-mobile-number" className="mb-1 block text-xs font-medium text-stone-600">Mobile Number</label>
            <input id="registerpage-mobile-number"
              required
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="10-digit mobile number"
              value={mobile}
              onChange={(e) => setMobile(e.target.value)}
              className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm focus:border-rose-900 focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="registerpage-email" className="mb-1 block text-xs font-medium text-stone-600">Email</label>
            <input id="registerpage-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm focus:border-rose-900 focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="registerpage-password" className="mb-1 block text-xs font-medium text-stone-600">Password</label>
            <PasswordInput id="registerpage-password" value={password} onChange={setPassword} autoComplete="new-password" />
            <p className="mt-1 text-xs text-stone-500">{NEW_PASSWORD_HINT}</p>
          </div>
          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-full bg-rose-900 py-3 text-sm font-semibold text-white transition hover:bg-rose-800 disabled:opacity-50"
          >
            {loading ? "Creating account…" : "Create Account"}
          </button>
        </form>
      )}
      <p className="mt-4 text-center text-sm text-stone-500">
        Already have an account?{" "}
        <Link to="/login" state={state} className="font-medium text-rose-900 hover:underline">
          Sign in
        </Link>
      </p>
    </div>
  );
}
