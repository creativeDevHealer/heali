"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { checkEmailAvailability } from "@/app/(public)/auth/actions";

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Waits for typing to pause, so a half-typed address is never checked. */
function useSettled<T>(value: T, delay: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

/**
 * "This address is already registered" under a sign-up form's email field —
 * client notes 2026-10-04: say so right away, not only after the whole form
 * has been filled in and sent.
 *
 * Checks once typing pauses (which also covers leaving the field), once per
 * address — TanStack Query caches each answer, so going back and forth between
 * two spellings asks the server twice at most. Renders nothing unless the
 * address is taken; the server check is throttled, and "unknown" stays silent.
 */
export function EmailTakenHint({
  email,
  loginHref = "/login",
  note,
}: {
  /** The email field's live value. */
  email: string | undefined;
  /** Where "log in" goes — a form in the middle of a purchase passes its return path. */
  loginHref?: string;
  /**
   * An extra line under the hint — the therapist form explains that the
   * existing account can join as a therapist (client notes 2026-10-25).
   */
  note?: string;
}) {
  const t = useTranslations("accountFix");
  const address = useSettled((email ?? "").trim().toLowerCase(), 600);
  const checkable = address.length <= 254 && EMAIL_SHAPE.test(address);

  const { data } = useQuery({
    queryKey: ["email-availability", address],
    queryFn: () => checkEmailAvailability(address),
    enabled: checkable,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });

  if (!checkable || data?.status !== "taken") return null;

  return (
    <p role="alert" className="text-[13px] text-destructive">
      {t("emailTaken")}{" "}
      {t.rich("emailTakenActions", {
        login: (chunks) => (
          <Link href={loginHref} className="font-medium text-primary underline-offset-4 hover:underline">
            {chunks}
          </Link>
        ),
        reset: (chunks) => (
          <Link
            href={`/forgot-password?email=${encodeURIComponent(address)}`}
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            {chunks}
          </Link>
        ),
      })}
      {note && <span className="mt-1 block text-foreground">{note}</span>}
    </p>
  );
}
