import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import type { Session, User } from "@supabase/supabase-js";
import { isSupabaseConfigured, supabase } from "@/lib/supabase";
import { siteConfig } from "@/config/site";
import type { Profile } from "@/types";
import { isPrivateSignupOutcome, newPasswordError } from "@/lib/authPolicy";

interface AuthContextValue {
  user: User | null;
  session: Session | null;
  profile: Profile | null;
  loading: boolean;
  isAdmin: boolean;
  /** True when this account has 2-step login switched on but the code has not been entered in this session yet. */
  mfaRequired: boolean;
  refreshMfa: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<{ error?: string }>;
  signUp: (email: string, password: string, fullName: string, mobile: string, checkout?: URLSearchParams) => Promise<{ error?: string }>;
  requestPasswordReset: (email: string) => Promise<{ error?: string }>;
  updatePassword: (newPassword: string) => Promise<{ error?: string }>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

/** Returns `prev` when `next` is the same, unchanged user (so React sees no change), otherwise `next`. */
function sameUser(prev: User | null, next: User | null | undefined): User | null {
  if (!next) return null;
  if (prev && prev.id === next.id && prev.updated_at === next.updated_at && prev.email === next.email) return prev;
  return next;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [mfaRequired, setMfaRequired] = useState(false);
  const navigate = useNavigate();
  // Which user's profile is already loaded (so token refreshes / tab focus do not show a spinner again).
  const profileUserId = useRef<string | null>(null);

  async function loadProfile(userId: string, metaMobile?: string) {
    const { data } = await supabase.from("profiles").select("*").eq("user_id", userId).maybeSingle();
    let row = data as Profile | null;
    // The mobile number is typed at sign-up, but the profile can't be written
    // until the email is confirmed (no session yet). It rides along in the
    // sign-up metadata; the first time the customer is signed in, copy it over.
    if (row && !row.mobile && metaMobile) {
      const { error } = await supabase.from("profiles").update({ mobile: metaMobile }).eq("user_id", userId);
      if (!error) row = { ...row, mobile: metaMobile };
    }
    // Same data as before -> keep the old object, so nothing re-renders or reloads for no reason.
    setProfile((prev) => (prev && row && JSON.stringify(prev) === JSON.stringify(row) ? prev : row));
    profileUserId.current = userId;
  }

  /** Reads the assurance level from the stored session (no network call). */
  async function checkMfa() {
    try {
      const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      // Unknown assurance is not a successful check. Keep the existing enrollment path for known AAL1 accounts.
      setMfaRequired(!!error || !data?.currentLevel || (data.currentLevel !== "aal2" && data.nextLevel === "aal2"));
    } catch {
      setMfaRequired(true);
    }
  }

  function metaMobileOf(u: User | null | undefined): string | undefined {
    const m = u?.user_metadata?.mobile;
    return typeof m === "string" && m ? m : undefined;
  }

  useEffect(() => {
    if (!isSupabaseConfigured) {
      setLoading(false);
      return;
    }

    supabase.auth.getSession().then(async ({ data }) => {
      setSession(data.session);
      setUser((prev) => sameUser(prev, data.session?.user));
      if (data.session?.user) {
        await Promise.all([loadProfile(data.session.user.id, metaMobileOf(data.session.user)), checkMfa()]);
      }
      setLoading(false);
    });

    // A password-reset email link can land on any page (e.g. the home page when the reset
    // address is not allowed in Supabase). Always take the customer to the "new password" form.
    if (/type=recovery/.test(window.location.hash) || /type=recovery/.test(window.location.search)) {
      navigate("/reset-password", { replace: true });
    }

    const { data: sub } = supabase.auth.onAuthStateChange((_event, newSession) => {
      if (_event === "PASSWORD_RECOVERY") navigate("/reset-password", { replace: true });
      setSession(newSession);
      // Supabase repeats SIGNED_IN with a brand-new user object whenever the tab is opened again or the
      // token renews. If it is the same person, keep the old object: otherwise the cart, wishlist and
      // checkout would reload (and flash a spinner) each time.
      setUser((prev) => sameUser(prev, newSession?.user));
      if (newSession?.user) {
        const uid = newSession.user.id;
        if (profileUserId.current !== uid) {
          // A new sign-in: hold the "checking" state until the role is known, so the admin pages
          // do not bounce a real admin to the login page while the profile is still loading.
          setLoading(true);
          Promise.all([loadProfile(uid, metaMobileOf(newSession.user)), checkMfa()]).finally(() => setLoading(false));
        } else {
          loadProfile(uid, metaMobileOf(newSession.user));
          void checkMfa();
        }
      } else {
        profileUserId.current = null;
        setProfile(null);
        setMfaRequired(false);
      }
    });

    return () => sub.subscription.unsubscribe();
  }, []);

  async function signIn(email: string, password: string) {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    return { error: error?.message };
  }

  async function signUp(email: string, password: string, fullName: string, mobile: string, checkout?: URLSearchParams) {
    const policyError = newPasswordError(password);
    if (policyError) return { error: policyError };
    // Explicit redirect: don't rely on Supabase's dashboard "Site URL" being
    // correct — build it from where the app is actually running right now.
    const base = siteConfig.basePath === "/" ? "" : siteConfig.basePath.replace(/\/$/, "");
    // After confirming, land on My Account (already signed in) with a welcome note.
    const emailRedirectTo = `${window.location.origin}${base}/account?verified=1${checkout ? "&" + checkout.toString() : ""}`;

    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { full_name: fullName, mobile }, emailRedirectTo },
    });
    if (error) {
      if (isPrivateSignupOutcome(error)) return {};
      // Never return a raw account-existence detail in the public form.
      return { error: /rate|too many|seconds/i.test(error.message) ? "Please wait before trying again." : "Could not complete registration. Please check your details and try again." };
    }
    // Preserve Supabase's privacy-safe response. Only update the profile if
    // signup actually returned an authenticated session for this user.
    if (data.session && data.user && data.session.user.id === data.user.id) {
      // Works only when a session exists (email confirmation off); otherwise the
      // metadata above + loadProfile() fill the mobile number after first sign-in.
      await supabase.from("profiles").update({ full_name: fullName, mobile }).eq("user_id", data.user.id);
    }
    return {};
  }

  async function requestPasswordReset(email: string) {
    const base = siteConfig.basePath === "/" ? "" : siteConfig.basePath.replace(/\/$/, "");
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}${base}/reset-password`,
    });
    return { error: error?.message };
  }

  async function updatePassword(newPassword: string) {
    // Do not rely on an old UI profile snapshot to select the password policy.
    const { data: current, error: userError } = await supabase.auth.getUser();
    if (userError || !current?.user) return { error: "Please request a new password reset link." };
    const { data: currentProfile, error: roleError } = await supabase.from("profiles")
      .select("role").eq("user_id", current.user.id).maybeSingle();
    if (roleError || !currentProfile || !["admin", "customer"].includes(currentProfile.role)) {
      return { error: "Could not verify your account type. Please try again." };
    }
    const policyError = newPasswordError(newPassword, currentProfile.role === "admin");
    if (policyError) return { error: policyError };
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    return { error: error?.message };
  }

  async function signOut() {
    await supabase.auth.signOut();
    setProfile(null);
    setMfaRequired(false);
  }

  async function refreshProfile() {
    if (user) await loadProfile(user.id, metaMobileOf(user));
  }

  const isAdmin = profile?.role === "admin";

  return (
    <AuthContext.Provider value={{ user, session, profile, loading, isAdmin, mfaRequired, refreshMfa: checkMfa, signIn, signUp, requestPasswordReset, updatePassword, signOut, refreshProfile }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
