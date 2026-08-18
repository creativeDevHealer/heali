"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Users } from "lucide-react";
import { AuthLayout } from "@/components/shared/auth-layout";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { createClient } from "@/lib/supabase/client";
import {
  acceptTeamInvite,
  fetchJoinPreview,
  type JoinPreview,
} from "../../dashboard/team/actions";

/**
 * Team invite landing — the other half of B2B note #53.
 *
 * Mirrors the gift claim page: readable signed-out so the invitee can see who
 * invited them, and both auth paths carry `?next=` back here so joining
 * completes in one pass.
 */
export default function JoinOrgPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = use(params);
  const t = useTranslations("business.join");
  // The claim page already carries the identical auth-gate copy — reuse it
  // rather than shipping a second translation of the same sentence.
  const tClaim = useTranslations("claim");
  const router = useRouter();

  const [preview, setPreview] = useState<JoinPreview | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSignedIn, setIsSignedIn] = useState(false);
  const [isJoining, setIsJoining] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    async function load() {
      const supabase = createClient();
      const [{ data }, invite] = await Promise.all([
        supabase.auth.getUser(),
        fetchJoinPreview(token),
      ]);
      setIsSignedIn(Boolean(data.user));
      setPreview(invite);
      setIsLoading(false);
    }
    void load();
  }, [token]);

  const handleJoin = async () => {
    setIsJoining(true);
    setError("");
    const result = await acceptTeamInvite(token);
    setIsJoining(false);
    if (result.success) router.push("/business/dashboard");
    else setError(result.error ?? tClaim("genericError"));
  };

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Spinner />
      </div>
    );
  }

  if (!preview) {
    return (
      <AuthLayout>
        <div className="flex flex-col items-center gap-4 text-center">
          <h1 className="text-[28px] font-semibold text-foreground">{t("invalidTitle")}</h1>
          <p className="text-[16px] font-light text-[#666]">{t("invalidBody")}</p>
          <Link href="/" className="text-primary underline-offset-4 hover:underline">
            {tClaim("toHome")}
          </Link>
        </div>
      </AuthLayout>
    );
  }

  const next = encodeURIComponent(`/business/join/${token}`);

  return (
    <AuthLayout>
      <div className="flex flex-col items-center gap-5 text-center">
        <div className="flex size-20 items-center justify-center rounded-full bg-accent/20">
          <Users className="size-10 text-primary" />
        </div>

        <h1 className="text-[28px] font-semibold leading-tight text-foreground md:text-[34px]">
          {t("title", { org: preview.orgName })}
        </h1>
        <p className="text-[15px] font-light text-[#666]">{t("subtitle")}</p>

        {error && <p className="text-[14px] text-destructive">{error}</p>}

        {isSignedIn ? (
          <Button onClick={handleJoin} disabled={isJoining} className="w-full max-w-[320px]">
            {isJoining ? (
              <Spinner size="sm" className="border-white/30 border-t-white" />
            ) : (
              t("joinButton")
            )}
          </Button>
        ) : (
          <div className="flex w-full max-w-[320px] flex-col gap-3">
            <Button onClick={() => router.push(`/login?next=${next}`)}>
              {tClaim("loginExisting")}
            </Button>
            <Button
              variant="secondary"
              className="bg-[#F4F7F7]"
              onClick={() => router.push(`/register/patient?next=${next}`)}
            >
              {tClaim("quickRegister")}
            </Button>
          </div>
        )}
      </div>
    </AuthLayout>
  );
}
