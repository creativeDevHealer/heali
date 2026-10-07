"use client";

import Image from "next/image";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { fetchAttendanceQr } from "./attendance-qr-actions";

interface QrState {
  bookingId: string;
  patientName: string;
  image?: string;
  url?: string;
}

/**
 * The code the therapist holds up at the end of a session (client,
 * 2026-10-06). The patient photographs it and confirms without signing in, so
 * the screen stays large and plain — it is read by a phone camera across a
 * treatment room.
 */
export function useAttendanceQr() {
  const t = useTranslations("practitionerPlus.attendanceQr");
  const [state, setState] = useState<QrState | null>(null);
  const [loading, setLoading] = useState(false);

  const open = async (bookingId: string, patientName: string) => {
    setState({ bookingId, patientName });
    setLoading(true);
    const result = await fetchAttendanceQr(bookingId);
    setLoading(false);
    if (!result.success) {
      setState(null);
      toast.error(result.error ?? t("failed"));
      return;
    }
    setState({ bookingId, patientName, image: result.image, url: result.url });
  };

  const dialog = (
    <Dialog open={state !== null} onOpenChange={(next) => !next && setState(null)}>
      <DialogContent className="max-w-[420px]">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>
            {state ? t("subtitle", { name: state.patientName }) : ""}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col items-center gap-4 py-2">
          {loading || !state?.image ? (
            <div className="flex h-[260px] items-center justify-center">
              <Spinner />
            </div>
          ) : (
            <>
              <Image
                src={state.image}
                alt={t("title")}
                width={260}
                height={260}
                unoptimized
                className="rounded-[12px] border border-border-input"
              />
              <p className="text-center text-[14px] text-muted-foreground">{t("hint")}</p>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );

  return { openAttendanceQr: open, attendanceQrDialog: dialog };
}
