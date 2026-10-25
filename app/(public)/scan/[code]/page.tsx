import { getTranslations } from "next-intl/server";
import { getUser } from "@/lib/supabase/server";
import { fetchScanPractitioner } from "./actions";
import { ScanFlow } from "./scan-flow";

/**
 * Where the therapist's printed card leads — PRD §9.3.
 *
 * Open to everyone (client notes 2026-10-25: "scanning should lead to
 * confirming the treatment WITHOUT logging in"). A signed-in patient keeps the
 * one-tap confirmation; anyone else identifies their booking by email or phone
 * and confirms from the link sent to the account's inbox (see ./actions.ts).
 */
export default async function ScanPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const tGuest = await getTranslations("scanGuest");
  const [practitioner, user] = await Promise.all([fetchScanPractitioner(code), getUser()]);

  if (!practitioner) {
    return (
      <Centered>
        <h1 className="text-[24px] font-bold text-black">{tGuest("invalidTitle")}</h1>
        <p className="mt-3 text-[16px] text-muted-foreground">{tGuest("invalidBody")}</p>
      </Centered>
    );
  }

  return (
    <Centered>
      <h1 className="text-[24px] font-bold text-black">{tGuest("title")}</h1>
      <p className="mt-2 text-[16px] text-muted-foreground">
        {tGuest("withPractitioner", { name: practitioner.name })}
      </p>
      <ScanFlow code={code} signedIn={Boolean(user)} />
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
