// Supabase Auth enforces the global 8-character minimum. The app requires 15
// for administrator password changes; this is not a role-specific Auth server policy.
export const MIN_NEW_PASSWORD_LENGTH = 8;
export const MIN_ADMIN_PASSWORD_LENGTH = 15;
export function newPasswordHint(isAdmin = false): string {
  return `Use at least ${isAdmin ? MIN_ADMIN_PASSWORD_LENGTH : MIN_NEW_PASSWORD_LENGTH} characters. A long, unique passphrase works well.`;
}
export const NEW_PASSWORD_HINT = newPasswordHint();
export function newPasswordError(password: string, isAdmin = false): string | undefined {
  return Array.from(password).length < (isAdmin ? MIN_ADMIN_PASSWORD_LENGTH : MIN_NEW_PASSWORD_LENGTH) ? newPasswordHint(isAdmin) : undefined;
}
export function isPrivateSignupOutcome(error: { code?: string; message?: string } | null): boolean {
  return !!error && (["user_already_exists", "email_exists"].includes(error.code ?? "") ||
    /^(user already registered|a user with this email address has already been registered)\.?$/i.test(error.message ?? ""));
}
