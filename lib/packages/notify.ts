import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email/client";
import { localeForEmail, localeForUser, localesForEmails } from "@/lib/email/locale";
import { publicSiteUrl } from "@/lib/site-url";
import { localisedSnapshotName } from "@/lib/taxonomy/localised";
import {
  packageCancellationApprovedEmail,
  packageCancellationRejectedEmail,
  packageCancellationRequestedAdminEmail,
  packageFamilyInviteEmail,
} from "@/lib/email/packages-templates";
import type { Locale } from "@/i18n/request";

/**
 * Who hears about what, for package sharing and package cancellation.
 *
 * Every send here is best-effort: the action that triggered it has already
 * committed, so a failed email or notification is logged and never undoes it.
 * In-app rows store names and amounts, not sentences, so the bell renders them
 * in the reader's own language; emails are written in the recipient's stored
 * language (lib/email/locale.ts).
 */

/** The package's name in `locale` — the snapshot, or the catalogue's English one while it still matches. */
async function packageNameFor(
  snapshot: string,
  catalogueId: string | null,
  locale: Locale
): Promise<string> {
  if (locale !== "en" || !catalogueId) return snapshot;
  const { data } = await createAdminClient()
    .from("treatment_packages")
    .select("name, name_en")
    .eq("id", catalogueId)
    .maybeSingle();
  return localisedSnapshotName(snapshot, data, locale);
}

async function notify(userId: string, type: string, payload: Record<string, unknown>) {
  const { error } = await createAdminClient()
    .from("notifications")
    .insert({ user_id: userId, type, payload });
  if (error) console.error(`[packages/notify] ${type} notification failed:`, error);
}

/**
 * Terms §8.5 — tell someone a package was shared with them: an email to the
 * address the holder gave, and the bell too when an account already uses it.
 */
export async function notifyFamilyMemberAdded(params: {
  memberName: string;
  memberEmail: string;
  holderName: string;
  packageName: string;
  catalogueId: string | null;
}): Promise<void> {
  try {
    const admin = createAdminClient();
    const locale = await localeForEmail(params.memberEmail);
    const base = publicSiteUrl();
    const template = packageFamilyInviteEmail({
      memberName: params.memberName,
      holderName: params.holderName,
      packageName: await packageNameFor(params.packageName, params.catalogueId, locale),
      memberEmail: params.memberEmail,
      walletLink: `${base}/wallet`,
      registerLink: `${base}/register/patient?next=${encodeURIComponent("/wallet")}`,
      locale,
    });
    await sendEmail({ to: params.memberEmail, subject: template.subject, html: template.html });

    // Stored addresses are lowercase (see localesForEmails), and so is this one.
    const { data: account } = await admin
      .from("users")
      .select("id")
      .eq("email", params.memberEmail.trim().toLowerCase())
      .maybeSingle();
    if (account) {
      await notify(account.id as string, "package_shared", {
        holderName: params.holderName || null,
        packageName: params.packageName,
      });
    }
  } catch (err) {
    console.error("[notifyFamilyMemberAdded] failed:", err);
  }
}

/** Terms §9 — a cancellation request is waiting on /admin/refund-requests. */
export async function notifyAdminsOfCancellationRequest(params: {
  requesterName: string;
  packageName: string;
  refundAmount: number;
}): Promise<void> {
  try {
    const admin = createAdminClient();
    const { data: admins } = await admin.from("users").select("id, email").eq("role", "admin");
    if (!admins || admins.length === 0) return;

    await admin.from("notifications").insert(
      admins.map((a: { id: string }) => ({
        user_id: a.id,
        type: "package_cancellation_requested",
        payload: {
          // Null rather than a fallback: the panel supplies one in the admin's
          // own language.
          requesterName: params.requesterName || null,
          packageName: params.packageName,
          amount: params.refundAmount,
        },
      }))
    );

    const emails = admins
      .map((a: { email: string | null }) => a.email)
      .filter((e): e is string => Boolean(e));
    const locales = await localesForEmails(emails);
    const link = `${publicSiteUrl()}/admin/refund-requests`;
    await Promise.all(
      emails.map((email) => {
        const template = packageCancellationRequestedAdminEmail({
          requesterName: params.requesterName,
          packageName: params.packageName,
          refundAmount: params.refundAmount,
          link,
          locale: locales.get(email.trim().toLowerCase()) ?? "he",
        });
        return sendEmail({ to: email, subject: template.subject, html: template.html });
      })
    );
  } catch (err) {
    console.error("[notifyAdminsOfCancellationRequest] failed:", err);
  }
}

interface Party {
  id: string | null;
  name: string | null;
  email: string | null;
}

/**
 * Terms §8.6 — the cancellation was approved. The requester and the payer are
 * told (once, when they are the same person), and so is a gift's recipient
 * whose package the buyer cancelled.
 */
export async function notifyCancellationApproved(params: {
  requester: Party;
  payer: Party;
  holder: Party | null;
  packageName: string;
  catalogueId: string | null;
  refundAmount: number;
  method: "card" | "manual";
}): Promise<void> {
  const sameAs = (a: Party, b: Party) =>
    (a.id && b.id && a.id === b.id) ||
    (!!a.email && !!b.email && a.email.trim().toLowerCase() === b.email.trim().toLowerCase());

  const recipients: { party: Party; isPayer: boolean; canceledByBuyer: boolean }[] = [
    { party: params.payer, isPayer: true, canceledByBuyer: false },
  ];
  if (!sameAs(params.requester, params.payer)) {
    recipients.push({ party: params.requester, isPayer: false, canceledByBuyer: false });
  }
  if (
    params.holder &&
    !sameAs(params.holder, params.payer) &&
    !sameAs(params.holder, params.requester)
  ) {
    recipients.push({ party: params.holder, isPayer: false, canceledByBuyer: true });
  }

  await Promise.all(
    recipients.map(async ({ party, isPayer, canceledByBuyer }) => {
      try {
        if (party.id) {
          await notify(party.id, "package_cancellation_approved", {
            packageName: params.packageName,
            amount: params.refundAmount,
            isPayer,
            canceledByBuyer,
          });
        }
        if (!party.email) return;
        const locale = party.id ? await localeForUser(party.id) : await localeForEmail(party.email);
        const template = packageCancellationApprovedEmail({
          name: party.name ?? "",
          packageName: await packageNameFor(params.packageName, params.catalogueId, locale),
          refundAmount: params.refundAmount,
          method: params.method,
          isPayer,
          canceledByBuyer,
          locale,
        });
        await sendEmail({ to: party.email, subject: template.subject, html: template.html });
      } catch (err) {
        console.error("[notifyCancellationApproved] failed:", err);
      }
    })
  );
}

/** The team declined the request; only the person who asked is told. */
export async function notifyCancellationRejected(params: {
  requester: Party;
  packageName: string;
  catalogueId: string | null;
  notes: string | null;
}): Promise<void> {
  try {
    const { requester } = params;
    if (requester.id) {
      await notify(requester.id, "package_cancellation_rejected", {
        packageName: params.packageName,
      });
    }
    if (!requester.email) return;
    const locale = requester.id ? await localeForUser(requester.id) : await localeForEmail(requester.email);
    const template = packageCancellationRejectedEmail({
      name: requester.name ?? "",
      packageName: await packageNameFor(params.packageName, params.catalogueId, locale),
      notes: params.notes,
      locale,
    });
    await sendEmail({ to: requester.email, subject: template.subject, html: template.html });
  } catch (err) {
    console.error("[notifyCancellationRejected] failed:", err);
  }
}
