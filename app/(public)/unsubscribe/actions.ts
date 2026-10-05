"use server";

import { isValidUnsubscribeToken, setMarketingOptOut } from "@/lib/email/marketing";

/**
 * Unsubscribe from marketing email, or subscribe again — the page behind the
 * link in the lifecycle emails' footer (lib/email/marketing.ts). No sign-in:
 * the signed token in the link is the proof, checked again here.
 */
export async function updateMarketingEmails(
  userId: string,
  token: string,
  subscribe: boolean
): Promise<{ success: boolean }> {
  if (!isValidUnsubscribeToken(userId, token)) return { success: false };
  return { success: await setMarketingOptOut(userId, !subscribe) };
}
