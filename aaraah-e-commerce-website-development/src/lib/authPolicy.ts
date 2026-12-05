// One client-side policy for newly created or reset passwords. Existing sign-ins are unaffected.
// The Supabase Auth dashboard must independently enforce the same minimum.
export const MIN_NEW_PASSWORD_LENGTH = 15;
export const NEW_PASSWORD_HINT = `Use at least ${MIN_NEW_PASSWORD_LENGTH} characters. A long, unique passphrase works well.`;
export function newPasswordError(password: string): string | undefined {
  return Array.from(password).length < MIN_NEW_PASSWORD_LENGTH ? NEW_PASSWORD_HINT : undefined;
}
export function isPrivateSignupOutcome(error: { code?: string; message?: string } | null): boolean {
  return !!error && (["user_already_exists", "email_exists"].includes(error.code ?? "") ||
    /^(user already registered|a user with this email address has already been registered)\.?$/i.test(error.message ?? ""));
}
