import "server-only";

import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { checkRateLimit } from "@/lib/rate-limit";

/**
 * Change the signed-in user's password — only after their current one checks
 * out (PRD §12.1).
 *
 * A session alone isn't enough to replace the password: a browser left signed
 * in, or a stolen session cookie, would otherwise turn into a permanent
 * takeover of the account. So the current password is verified here, on the
 * server, and the attempts are rate-limited per account so the form can't be
 * used to guess it.
 *
 * The check signs in on a separate, throwaway client that keeps nothing: the
 * session the user is actually using is never replaced, and the one the check
 * opened is revoked straight after.
 *
 * Returns user copy for every failure, so callers can hand `error` straight to
 * the form.
 */
export async function changeOwnPassword(
  currentPassword: string,
  newPassword: string
): Promise<{ success: true } | { success: false; error: string }> {
  const t = await getTranslations("securityPlus.password");
  const tErrors = await getTranslations("actionErrors");
  const tValidation = await getTranslations("validation");

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user?.email) return { success: false, error: tErrors("notSignedIn") };

  if (typeof currentPassword !== "string" || currentPassword.length === 0) {
    return { success: false, error: t("currentRequired") };
  }
  if (typeof newPassword !== "string" || newPassword.length < 8) {
    return { success: false, error: tValidation("passwordMin") };
  }
  if (newPassword.length > 72) return { success: false, error: tValidation("passwordMax") };

  // Five tries per account per 15 minutes — plenty for a typo, useless for
  // guessing.
  const rl = await checkRateLimit({
    bucket: "password-change",
    max: 5,
    windowSeconds: 15 * 60,
    identifier: user.id,
  });
  if (!rl.success) {
    return { success: false, error: tErrors("tooManyAttempts", { seconds: rl.retryAfterSeconds }) };
  }

  const verifier = createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }
  );
  const { data: verified, error: verifyError } = await verifier.auth.signInWithPassword({
    email: user.email,
    password: currentPassword,
  });
  if (verified.session) {
    // Only the session this check opened — the user's own stays signed in.
    await verifier.auth.signOut({ scope: "local" }).catch(() => {});
  }
  if (verifyError || verified.user?.id !== user.id) {
    // An account that only ever signed in with Google has no password to
    // check; they set one through "forgot password", which proves the inbox.
    const hasPasswordLogin = (user.identities ?? []).some((i) => i.provider === "email");
    if (user.identities && !hasPasswordLogin) {
      return { success: false, error: t("noPasswordOnAccount") };
    }
    return { success: false, error: tErrors("currentPasswordIncorrect") };
  }

  const { error } = await supabase.auth.updateUser({ password: newPassword });
  if (error) {
    if (error.code === "same_password") return { success: false, error: t("samePassword") };
    if (error.code === "weak_password") return { success: false, error: t("weakPassword") };
    console.error("[changeOwnPassword] update failed:", error.message);
    return { success: false, error: t("changeFailed") };
  }
  return { success: true };
}
