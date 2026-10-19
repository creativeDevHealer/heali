"use client";

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { CheckCircle2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { FormField } from "@/components/ui/form-field";
import { cn } from "@/lib/utils";
import { B2B_EVENTS, trackEvent } from "@/lib/analytics/events";
import {
  MEETING_LIMITS,
  MEETING_TEAM_SIZES,
  type MeetingRequestInput,
  type MeetingTeamSize,
} from "@/lib/business/meeting";
import { requestBusinessMeeting } from "@/app/(business)/business/meeting-actions";

type FieldErrors = Partial<Record<keyof MeetingRequestInput, string>>;

const EMPTY = { fullName: "", companyName: "", email: "", phone: "", message: "" };

/**
 * "תיאום פגישת היכרות" — client notes 2026-10-19. The button and its form in
 * one piece, so the hero and the closing call to action each drop one in.
 *
 * @param source — where on the page it was opened, sent with the GA event.
 */
export function MeetingRequestButton({
  label,
  source,
  className,
}: {
  label: string;
  source: "hero" | "final_cta";
  className?: string;
}) {
  const t = useTranslations("business.landing.meeting");
  const [open, setOpen] = useState(false);
  const [fields, setFields] = useState(EMPTY);
  const [teamSize, setTeamSize] = useState<MeetingTeamSize | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const set = (key: keyof typeof EMPTY) => (value: string) => {
    setFields((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => ({ ...prev, [key]: undefined }));
  };

  const { mutate: submit, isPending } = useMutation({
    mutationFn: () =>
      requestBusinessMeeting({
        ...fields,
        // The server rejects a missing size with a field error.
        teamSize: (teamSize ?? "") as MeetingTeamSize,
      }),
    onSuccess: (result) => {
      if (result.success) {
        trackEvent(B2B_EVENTS.meetingRequested, { source, team_size: teamSize });
        trackEvent("generate_lead", { lead_source: "business_meeting" });
        setDone(true);
        return;
      }
      const next: FieldErrors = {};
      for (const [key, code] of Object.entries(result.fieldErrors ?? {})) {
        next[key as keyof MeetingRequestInput] = t(`errors.${code}`);
      }
      setErrors(next);
      setFormError(result.error ?? (Object.keys(next).length ? null : t("errors.failed")));
    },
    onError: () => setFormError(t("errors.failed")),
  });

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    // A finished request starts fresh next time; an unfinished one keeps
    // what was typed, in case the dialog was closed by accident.
    if (!next && done) {
      setFields(EMPTY);
      setTeamSize(null);
      setDone(false);
    }
    if (!next) setFormError(null);
  };

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className}>
        {label}
      </button>

      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-[520px]">
          {done ? (
            <div className="flex flex-col items-center gap-3 py-6 text-center">
              <CheckCircle2 className="size-12 text-primary" />
              <DialogTitle className="text-[22px] font-medium">{t("successTitle")}</DialogTitle>
              <DialogDescription className="text-[15px]">{t("successBody")}</DialogDescription>
              <Button className="mt-3" onClick={() => onOpenChange(false)}>
                {t("close")}
              </Button>
            </div>
          ) : (
            <form
              noValidate
              className="flex flex-col gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                setFormError(null);
                submit();
              }}
            >
              <DialogHeader>
                <DialogTitle className="text-[22px] font-medium">{t("title")}</DialogTitle>
                <DialogDescription className="text-[15px] leading-relaxed">
                  {t("description")}
                </DialogDescription>
              </DialogHeader>

              <div className="grid gap-4 sm:grid-cols-2">
                <FormField label={t("fullName")} htmlFor="meeting-name" required error={errors.fullName}>
                  <Input
                    id="meeting-name"
                    autoComplete="name"
                    maxLength={MEETING_LIMITS.fullName}
                    value={fields.fullName}
                    aria-invalid={Boolean(errors.fullName)}
                    onChange={(e) => set("fullName")(e.target.value)}
                  />
                </FormField>
                <FormField label={t("company")} htmlFor="meeting-company" required error={errors.companyName}>
                  <Input
                    id="meeting-company"
                    autoComplete="organization"
                    maxLength={MEETING_LIMITS.companyName}
                    value={fields.companyName}
                    aria-invalid={Boolean(errors.companyName)}
                    onChange={(e) => set("companyName")(e.target.value)}
                  />
                </FormField>
                <FormField label={t("email")} htmlFor="meeting-email" required error={errors.email}>
                  <Input
                    id="meeting-email"
                    type="email"
                    dir="ltr"
                    autoComplete="email"
                    maxLength={MEETING_LIMITS.email}
                    value={fields.email}
                    aria-invalid={Boolean(errors.email)}
                    onChange={(e) => set("email")(e.target.value)}
                  />
                </FormField>
                <FormField label={t("phone")} htmlFor="meeting-phone" required error={errors.phone}>
                  <Input
                    id="meeting-phone"
                    type="tel"
                    dir="ltr"
                    autoComplete="tel"
                    maxLength={MEETING_LIMITS.phone}
                    value={fields.phone}
                    aria-invalid={Boolean(errors.phone)}
                    onChange={(e) => set("phone")(e.target.value)}
                  />
                </FormField>
              </div>

              <fieldset className="flex flex-col gap-1.5">
                <legend className="mb-1.5 text-[14px] font-medium text-foreground">
                  {t("teamSize")}
                  <span className="ms-0.5 text-destructive">*</span>
                </legend>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {MEETING_TEAM_SIZES.map((size) => (
                    <button
                      key={size}
                      type="button"
                      aria-pressed={teamSize === size}
                      onClick={() => {
                        setTeamSize(size);
                        setErrors((prev) => ({ ...prev, teamSize: undefined }));
                      }}
                      className={cn(
                        "h-11 rounded-[10px] border text-[15px] tabular-nums transition-colors",
                        teamSize === size
                          ? "border-primary bg-primary text-white"
                          : "border-border-input bg-white text-foreground hover:border-primary"
                      )}
                    >
                      <span dir="ltr">{size}</span>
                    </button>
                  ))}
                </div>
                {errors.teamSize && <p className="text-[13px] text-destructive">{errors.teamSize}</p>}
              </fieldset>

              <FormField label={t("message")} htmlFor="meeting-message">
                <Textarea
                  id="meeting-message"
                  rows={3}
                  className="min-h-[96px]"
                  maxLength={MEETING_LIMITS.message}
                  value={fields.message}
                  onChange={(e) => set("message")(e.target.value)}
                />
              </FormField>

              {formError && <p className="text-[14px] text-destructive">{formError}</p>}

              <Button type="submit" size="lg" disabled={isPending} className="w-full">
                {t("submit")}
              </Button>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
