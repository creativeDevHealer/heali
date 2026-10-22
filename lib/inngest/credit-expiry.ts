import { inngest } from "./client";
import { createAdminClient } from "@/lib/supabase/admin";
import { isMissingColumnError } from "@/lib/supabase/schema-errors";

/**
 * Close business benefits past their two-year validity — client notes
 * 2026-10-20 §8 ("benefits are valid for two years from allocation").
 *
 * Only credit with an `expires_at` is touched: every other kind of credit has
 * none and never expires. Spending and balances already ignore past-expiry
 * credit (lib/credits/expiry.ts), so this is bookkeeping — it makes the wallet
 * history and the admin views say "expired" rather than "available".
 *
 * Before db/migrations/2026-10-credit-expiry.sql has run there is no column
 * (and no 'expired' status), so the run reports that and does nothing.
 */
export const expireBusinessCredits = inngest.createFunction(
  { id: "expire-business-credits", name: "Expire business credits after two years" },
  // Daily, early morning Israel time.
  { cron: "TZ=Asia/Jerusalem 15 3 * * *" },
  async ({ step }) => {
    return step.run("expire", async () => {
      const { data, error } = await createAdminClient()
        .from("credits")
        .update({ status: "expired" })
        .eq("status", "active")
        .not("expires_at", "is", null)
        .lte("expires_at", new Date().toISOString())
        .select("id");
      if (error) {
        if (isMissingColumnError(error)) return { expired: 0, skipped: "migration not applied" };
        throw new Error(`[expireBusinessCredits] ${error.message}`);
      }
      return { expired: data?.length ?? 0 };
    });
  }
);
