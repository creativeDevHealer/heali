import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Clock, PartyPopper, XCircle } from "lucide-react";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchMyOrg } from "../../actions";
import { TrackOnMount } from "@/components/analytics/track-on-mount";
import { B2B_EVENTS, GA_CURRENCY } from "@/lib/analytics/events";

function formatDate(iso: string) {
  const [y, m, d] = iso.split("-");
  return d && m && y ? `${d}/${m}/${y}` : iso;
}

/**
 * Where CardCom sends an organisation back after paying for a gift send
 * (client notes, 2026-09-17). The wizard's own state is gone after the
 * round trip, so this reads the send back — scoped to the viewer's own
 * organisation — and says where it stands.
 */
export default async function GiftSendCompletePage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string }>;
}) {
  const t = await getTranslations("business.send");
  const { id } = await searchParams;
  const org = await fetchMyOrg();

  const { data: send } =
    org && id
      ? await createAdminClient()
          .from("org_gift_sends")
          .select("id, recipient_count, total_amount, send_on, payment_status")
          .eq("id", id)
          .eq("org_id", org.id)
          .maybeSingle()
      : { data: null };

  const card = (children: React.ReactNode) => (
    <div className="min-h-screen bg-background">
      <div className="mx-auto flex max-w-[640px] flex-col items-center gap-4 px-4 py-16 text-center">
        <div className="flex w-full flex-col items-center gap-4 rounded-[16px] border border-border bg-white p-8">
          {children}
          <Link
            href="/business/dashboard"
            className="mt-2 inline-flex h-[44px] items-center justify-center rounded-[10px] bg-primary px-6 text-[15px] font-medium text-white hover:bg-primary/90"
          >
            {t("backToDashboard")}
          </Link>
        </div>
      </div>
    </div>
  );

  if (!send) {
    return card(<p className="text-[15px] text-muted-foreground">{t("complete.notFound")}</p>);
  }

  if (send.payment_status === "paid") {
    return card(
      <>
        {/* Client notes 2026-10-19 — the payment step of the B2B funnel,
            once per send however often this page is reloaded. */}
        <TrackOnMount
          event={B2B_EVENTS.paymentCompleted}
          onceKey={`gift-paid-${send.id as string}`}
          params={{
            payment_type: "gift",
            transaction_id: send.id as string,
            value: Number(send.total_amount) || 0,
            currency: GA_CURRENCY,
          }}
        />
        <PartyPopper className="size-10 text-primary" />
        <h1 className="text-[22px] font-semibold text-foreground">{t("giftSent")}</h1>
        <dl className="flex flex-col gap-1 text-[15px] text-muted-foreground">
          <div>{t("recipientsLine", { count: Number(send.recipient_count) || 0 })}</div>
          <div>{t("totalLine", { total: Number(send.total_amount) || 0 })}</div>
        </dl>
        <p className="text-[14px] text-muted-foreground">
          {send.send_on
            ? t("complete.scheduledNote", { date: formatDate(send.send_on as string) })
            : t("confirmationNote")}
        </p>
      </>
    );
  }

  if (send.payment_status === "failed") {
    return card(
      <>
        <XCircle className="size-10 text-destructive" />
        <p className="text-[16px] text-foreground">{t("paymentFailed")}</p>
      </>
    );
  }

  // Back from CardCom before its confirmation arrived.
  return card(
    <>
      <Clock className="size-10 text-primary" />
      <h1 className="text-[22px] font-semibold text-foreground">{t("complete.processingTitle")}</h1>
      <p className="text-[15px] text-muted-foreground">{t("complete.processingBody")}</p>
    </>
  );
}
