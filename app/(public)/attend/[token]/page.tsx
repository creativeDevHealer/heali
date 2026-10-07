import { getTranslations } from "next-intl/server";
import { fetchAttendanceBooking } from "./actions";
import { AttendConfirm } from "./attend-confirm";

/**
 * The page a patient lands on after photographing the code their therapist
 * shows at the end of the session (client, 2026-10-06).
 *
 * Deliberately signed-out: the token names the appointment, so there is
 * nothing left for a login to establish. It shows what is about to be
 * confirmed before the button, so nobody closes the wrong session by reflex.
 */
export default async function AttendPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const t = await getTranslations("surveyScan");
  const booking = await fetchAttendanceBooking(token);

  if (!booking) {
    return (
      <Centered>
        <h1 className="text-[24px] font-bold text-black">{t("attendInvalidTitle")}</h1>
        <p className="mt-3 text-[16px] text-muted-foreground">{t("attendInvalidBody")}</p>
      </Centered>
    );
  }

  if (booking.alreadyDone) {
    return (
      <Centered>
        <h1 className="text-[24px] font-bold text-black">{t("attendAlreadyTitle")}</h1>
        <p className="mt-3 text-[16px] text-muted-foreground">{t("attendAlreadyBody")}</p>
      </Centered>
    );
  }

  return (
    <Centered>
      <h1 className="text-[24px] font-bold text-black">{t("attendTitle")}</h1>
      <p className="mt-2 text-[16px] text-muted-foreground">{t("attendSubtitle")}</p>

      <dl className="mt-6 w-full rounded-[12px] border border-border-input bg-white p-4 text-[15px]">
        <Row label={t("attendWith")} value={booking.practitionerName} />
        {booking.domain && <Row label={t("attendTreatment")} value={booking.domain} />}
        <Row label={t("attendWhen")} value={`${booking.date} · ${booking.time}`} />
      </dl>

      <AttendConfirm token={token} />
    </Centered>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <div className="flex w-full max-w-[420px] flex-col items-center text-center">{children}</div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-border/60 py-2 last:border-0">
      <dd className="font-medium text-foreground">{value}</dd>
      <dt className="text-muted-foreground">{label}</dt>
    </div>
  );
}
