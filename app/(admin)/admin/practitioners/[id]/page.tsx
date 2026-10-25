"use client";

/* eslint-disable react-hooks/set-state-in-effect */

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useParams, useRouter } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { StatusBadge } from "@/components/shared/status-badge";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { FormField } from "@/components/ui/form-field";
import { toast } from "sonner";
import { useLocale, useTranslations } from "next-intl";
import { createClient } from "@/lib/supabase/client";
import { localisedName } from "@/lib/taxonomy/localised";
import type { Locale } from "@/i18n/request";
import { setPractitionerRecommended } from "../actions";
// Audited: every approve / reject / remove records who did it (admin requirements §7).
import {
  approvePractitionerAudited as approvePractitioner,
  rejectPractitionerAudited as rejectPractitioner,
  setPractitionerRemovedAudited as setPractitionerRemoved,
} from "../audited-actions";
import {
  setPractitionerProtectedSpace,
  updatePractitionerDetails,
  type PractitionerEdits,
} from "../actions";
import { AdminPractitionerEditPanel } from "./edit-panel";
import { PractitionerActivityPanel } from "./activity-panel";
import { TreatmentTypesReviewPanel } from "./treatment-types-panel";
import { TracksPanel } from "./tracks-panel";
import { PayoutOffsetsPanel } from "./offsets-panel";
import { SuspensionPanel } from "./suspension-panel";

interface PractitionerDetail {
  id: string;
  userId: string;
  name: string;
  email: string;
  phone: string;
  city: string;
  clinicCities: string[];
  clinicAddresses: string[];
  homeVisits: boolean;
  /** T54 — admin-granted badge, shown on the card and the public profile. */
  isRecommended: boolean;
  /** Admin requirements 2026-09 — protected space (מרחב מוגן) at the clinic. */
  hasProtectedSpace: boolean;
  /** Removed by admin: hidden from the site and blocked from logging in. */
  isRemoved: boolean;
  domainNames: string[];
  specialtyNames: string[];
  price: string;
  pricingModel: string;
  languages: string[];
  bio: string;
  status: string;
  rejectionReason: string;
  readsLocale: "he" | "en";
  createdAt: string;
  documents: { name: string; url: string }[];
}

const PRICING_MODELS = [
  { value: "per_treatment", labelKey: "pricingPerTreatment" },
  { value: "per_heali_package", labelKey: "pricingPerHealiPackage" },
] as const;

export default function AdminPractitionerDetailPage() {
  const t = useTranslations("admin.practitioners");
  const tc = useTranslations("common");
  const locale = useLocale() as Locale;
  const dateLocale = locale === "he" ? "he-IL" : "en-GB";
  const params = useParams();
  const router = useRouter();
  const id = params.id as string;

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [rejectReason, setRejectReason] = useState("");

  // Editable field state — what admin can override
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [city, setCity] = useState("");
  const [clinicCitiesText, setClinicCitiesText] = useState("");
  const [clinicAddressesText, setClinicAddressesText] = useState("");
  const [homeVisits, setHomeVisits] = useState(false);
  // T54 — held separately from the save form: the note makes this an immediate
  // admin action, not something that waits for "save changes".
  const [isRecommended, setIsRecommended] = useState(false);
  const [isTogglingBadge, setIsTogglingBadge] = useState(false);
  const [hasProtectedSpace, setHasProtectedSpace] = useState(false);
  const [isTogglingSpace, setIsTogglingSpace] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const tPanel = useTranslations("adminPanel.practitioners");
  const [pricingModel, setPricingModel] = useState("per_treatment");
  const [price, setPrice] = useState("");
  const [languagesText, setLanguagesText] = useState("");
  const [bio, setBio] = useState("");

  const { data: practitioner, isLoading, isError, refetch } = useQuery({
    // The taxonomy names in this payload are resolved per locale, so the cache
    // entry belongs to the locale it was fetched in.
    queryKey: ["admin-practitioner", id, locale],
    queryFn: async (): Promise<PractitionerDetail | null> => {
      const supabase = createClient();
      const { data: profile } = await supabase
        .from("practitioner_profiles")
        .select("*, users!inner(full_name, email, locale, is_blocked)")
        .eq("id", id)
        .single();

      if (!profile) return null;

      const domainIds = (profile.domain_ids as string[]) ?? [];
      const specialtyIds = (profile.specialty_ids as string[]) ?? [];
      let domainNames: string[] = [];
      let specialtyNames: string[] = [];

      if (domainIds.length > 0) {
        const { data } = await supabase
          .from("treatment_domains")
          .select("name, name_en")
          .in("id", domainIds);
        domainNames = (data ?? []).map((d) => localisedName(d, locale));
      }
      if (specialtyIds.length > 0) {
        const { data } = await supabase
          .from("specialties")
          .select("name, name_en")
          .in("id", specialtyIds);
        specialtyNames = (data ?? []).map((s) => localisedName(s, locale));
      }

      const { data: docs } = await supabase
        .from("practitioner_documents")
        .select("file_name, file_url")
        .eq("practitioner_id", id);

      const users = profile.users as unknown as {
        full_name: string;
        email: string;
        locale: string | null;
        is_blocked: boolean | null;
      };

      return {
        id: profile.id,
        userId: profile.user_id,
        name: users.full_name,
        email: users.email,
        phone: profile.phone ?? "",
        city: profile.city ?? "",
        clinicCities: (profile.clinic_cities as string[]) ?? [],
        clinicAddresses: (profile.clinic_addresses as string[]) ?? [],
        homeVisits: profile.home_visits ?? false,
        isRecommended: Boolean(profile.is_recommended),
        hasProtectedSpace: Boolean(profile.has_protected_space),
        isRemoved: Boolean(users.is_blocked),
        domainNames,
        specialtyNames,
        price: String(profile.price),
        pricingModel: profile.pricing_model,
        languages: (profile.languages as string[]) ?? [],
        bio: profile.bio ?? "",
        status: profile.verification_status,
        rejectionReason: profile.rejection_reason ?? "",
        // Which language this therapist reads — the rejection reason is free text
        // the admin types and the therapist receives verbatim by email, so the
        // admin needs to know which language to write it in.
        readsLocale: users.locale === "en" ? "en" : "he",
        createdAt: profile.created_at,
        documents: (docs ?? []).map((d: { file_name: string; file_url: string }) => ({
          name: d.file_name,
          url: d.file_url,
        })),
      };
    },
  });

  // Seed editable state with current values once the profile loads.
  useEffect(() => {
    if (!practitioner) return;
    setPhone(practitioner.phone);
    setEmail(practitioner.email);
    setCity(practitioner.city);
    setClinicCitiesText(practitioner.clinicCities.join(", "));
    setClinicAddressesText(practitioner.clinicAddresses.join("\n"));
    setHomeVisits(practitioner.homeVisits);
    setPricingModel(practitioner.pricingModel);
    setPrice(practitioner.price);
    setLanguagesText(practitioner.languages.join(", "));
    setBio(practitioner.bio);
    setIsRecommended(practitioner.isRecommended);
    setHasProtectedSpace(practitioner.hasProtectedSpace);
  }, [practitioner]);

  const handleRemoveToggle = async () => {
    if (!practitioner) return;
    const removing = !practitioner.isRemoved;
    const res = await setPractitionerRemoved(practitioner.id, removing);
    if (res.success) {
      toast.success(removing ? tPanel("removedToast") : tPanel("restoredToast"));
      void refetch();
    } else toast.error(res.error ?? tc("error"));
    setConfirmRemove(false);
  };

  const handleApprove = async () => {
    if (!practitioner) return;
    setIsSubmitting(true);
    const edits: PractitionerEdits = {
      phone,
      city,
      clinic_cities: clinicCitiesText.split(",").map((s) => s.trim()).filter(Boolean),
      clinic_addresses: clinicAddressesText.split("\n").map((s) => s.trim()).filter(Boolean),
      home_visits: homeVisits,
      pricing_model: pricingModel,
      price,
      languages: languagesText.split(",").map((s) => s.trim()).filter(Boolean),
      bio,
    };
    const res = await approvePractitioner(practitioner.id, edits);
    setIsSubmitting(false);
    if (res.success) {
      const changes = res.changedFieldLabels ?? [];
      toast.success(
        changes.length === 0
          ? t("approveSuccessEmail")
          : t("approveSuccessWithChanges", { fields: changes.join(", ") })
      );
      router.push("/admin/practitioners");
    } else {
      toast.error(res.error);
    }
  };

  /**
   * T80 — save the profile fields without approving.
   *
   * Approval previously carried the only write path, so an already-approved
   * therapist's details couldn't be corrected from here at all.
   */
  const handleSaveProfile = async () => {
    if (!practitioner) return;
    setIsSubmitting(true);
    const res = await updatePractitionerDetails(practitioner.id, {
      // Only sent when changed — it is the login, so a no-op write is avoided.
      ...(email.trim() && email.trim().toLowerCase() !== practitioner.email.toLowerCase()
        ? { email }
        : {}),
      phone,
      city,
      clinic_cities: clinicCitiesText.split(",").map((s) => s.trim()).filter(Boolean),
      clinic_addresses: clinicAddressesText.split("\n").map((s) => s.trim()).filter(Boolean),
      home_visits: homeVisits,
      pricing_model: pricingModel,
      price,
      languages: languagesText.split(",").map((s) => s.trim()).filter(Boolean),
      bio,
    });
    setIsSubmitting(false);
    if (res.success) {
      toast.success(t("saveSuccess"));
      void refetch();
    } else {
      toast.error(res.error ?? tc("error"));
    }
  };

  const handleReject = async () => {
    if (!practitioner) return;
    if (!rejectReason.trim()) { toast.error(t("rejectReasonRequired")); return; }
    setIsSubmitting(true);
    const res = await rejectPractitioner(practitioner.id, rejectReason);
    setIsSubmitting(false);
    if (res.success) {
      toast.success(t("rejectSuccessEmail"));
      router.push("/admin/practitioners");
    } else {
      toast.error(res.error);
    }
  };

  if (isLoading) return <div className="flex min-h-[60vh] items-center justify-center"><Spinner /></div>;
  if (isError)
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3">
        <p className="text-[15px] text-muted-foreground">{t("detailLoadError")}</p>
        <Button onClick={() => void refetch()} variant="secondary" className="bg-[#f4f7f7]">{t("retry")}</Button>
      </div>
    );
  if (!practitioner) return <div className="flex min-h-[60vh] items-center justify-center text-muted-foreground">{t("notFound")}</div>;

  const isPending = ["submitted", "pending_approval"].includes(practitioner.status);

  return (
    <div>
      <button onClick={() => router.push("/admin/practitioners")} className="flex items-center gap-2 text-muted-foreground hover:text-black mb-6">
        <ArrowRight className="size-4" /> {t("backToList")}
      </button>

      <div className="flex flex-col lg:flex-row gap-8">
        <div className="flex-1">
          <div className="rounded-[12px] border border-border bg-white p-6">
            <div className="flex items-center justify-between mb-6">
              <h1 className="text-[24px] font-bold text-black">{practitioner.name}</h1>
              <StatusBadge status={practitioner.status as "draft" | "submitted" | "approved" | "rejected"} />
            </div>

            {/* T54 — Recommended Therapist. Applies immediately and never goes
                through the approvals queue; the note is explicit about that. */}
            <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-border-input bg-[#f9f9f9] px-4 py-3">
              <div>
                <p className="text-[14px] font-medium text-black">{t("recommendedLabel")}</p>
                <p className="text-[13px] text-muted-foreground">{t("recommendedHint")}</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={isRecommended}
                disabled={isTogglingBadge}
                onClick={async () => {
                  const next = !isRecommended;
                  setIsTogglingBadge(true);
                  // Optimistic: the switch answers at once and rolls back if
                  // the server refuses.
                  setIsRecommended(next);
                  const result = await setPractitionerRecommended(practitioner.id, next);
                  if (result.success) {
                    toast.success(next ? t("recommendedOn") : t("recommendedOff"));
                  } else {
                    setIsRecommended(!next);
                    toast.error(result.error);
                  }
                  setIsTogglingBadge(false);
                }}
                className={`relative h-[28px] w-[52px] shrink-0 rounded-full transition-colors disabled:opacity-60 ${
                  isRecommended ? "bg-primary" : "bg-border-input"
                }`}
              >
                <span
                  className={`absolute top-[3px] size-[22px] rounded-full bg-white transition-all ${
                    isRecommended ? "start-[27px]" : "start-[3px]"
                  }`}
                />
              </button>
            </div>

            {/* Admin requirements 2026-09 — protected space (מרחב מוגן) */}
            <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-border-input bg-[#f9f9f9] px-4 py-3">
              <div>
                <p className="text-[14px] font-medium text-black">{tPanel("protectedSpaceLabel")}</p>
                <p className="text-[13px] text-muted-foreground">{tPanel("protectedSpaceHint")}</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={hasProtectedSpace}
                disabled={isTogglingSpace}
                onClick={async () => {
                  const next = !hasProtectedSpace;
                  setIsTogglingSpace(true);
                  setHasProtectedSpace(next);
                  const result = await setPractitionerProtectedSpace(practitioner.id, next);
                  if (result.success) {
                    toast.success(next ? tPanel("protectedOn") : tPanel("protectedOff"));
                  } else {
                    setHasProtectedSpace(!next);
                    toast.error(result.error ?? tc("error"));
                  }
                  setIsTogglingSpace(false);
                }}
                className={`relative h-[28px] w-[52px] shrink-0 rounded-full transition-colors disabled:opacity-60 ${
                  hasProtectedSpace ? "bg-primary" : "bg-border-input"
                }`}
              >
                <span
                  className={`absolute top-[3px] size-[22px] rounded-full bg-white transition-all ${
                    hasProtectedSpace ? "start-[27px]" : "start-[3px]"
                  }`}
                />
              </button>
            </div>

            {/* Read-only identity */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5 mb-6">
              <FormField label={t("labelJoinDate")} htmlFor="date">
                <div className="h-[48px] rounded-[10px] border border-border-input bg-[#f9f9f9] px-3 flex items-center text-[14px]">{new Date(practitioner.createdAt).toLocaleDateString(dateLocale)}</div>
              </FormField>
              <FormField label={t("labelDomains")} htmlFor="domains">
                <div className="min-h-[48px] rounded-[10px] border border-border-input bg-[#f9f9f9] px-3 py-2 flex flex-wrap gap-1 items-center text-[14px]">
                  {practitioner.domainNames.length > 0 ? practitioner.domainNames.join(", ") : "—"}
                </div>
              </FormField>
              <FormField label={t("labelSpecialties")} htmlFor="specialties">
                <div className="min-h-[48px] rounded-[10px] border border-border-input bg-[#f9f9f9] px-3 py-2 flex flex-wrap gap-1 items-center text-[14px]">
                  {practitioner.specialtyNames.length > 0 ? practitioner.specialtyNames.join(", ") : "—"}
                </div>
              </FormField>
            </div>

            {/* Editable fields — admin checklist */}
            <h2 className="text-[16px] font-semibold text-black mb-3">{t("editableSectionTitle")}</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {/* Client notes 2026-10-25 — email, phone and city are all editable. */}
              <FormField label={t("labelEmail")} htmlFor="email">
                <Input id="email" type="email" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} />
              </FormField>
              <FormField label={t("labelPhone")} htmlFor="phone">
                <Input id="phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
              </FormField>
              <FormField label={t("labelCity")} htmlFor="city">
                <Input id="city" value={city} onChange={(e) => setCity(e.target.value)} />
              </FormField>
              <FormField label={t("labelClinicCities")} htmlFor="clinicCities">
                <Input id="clinicCities" value={clinicCitiesText} onChange={(e) => setClinicCitiesText(e.target.value)} />
              </FormField>
              <FormField label={t("labelLanguages")} htmlFor="languages">
                <Input id="languages" value={languagesText} onChange={(e) => setLanguagesText(e.target.value)} />
              </FormField>
              <FormField label={t("labelPricingModel")} htmlFor="pricingModel">
                <select
                  id="pricingModel"
                  value={pricingModel}
                  onChange={(e) => setPricingModel(e.target.value)}
                  className="h-[48px] w-full rounded-[10px] border border-border-input bg-white px-3 text-[14px]"
                >
                  {PRICING_MODELS.map((m) => (
                    <option key={m.value} value={m.value}>{t(m.labelKey)}</option>
                  ))}
                </select>
              </FormField>
              <FormField label={t("labelPrice")} htmlFor="price">
                <Input id="price" type="number" value={price} onChange={(e) => setPrice(e.target.value)} />
              </FormField>
            </div>

            <div className="mt-5 flex flex-col gap-5">
              <FormField label={t("labelClinicAddresses")} htmlFor="clinicAddresses">
                <textarea
                  id="clinicAddresses"
                  value={clinicAddressesText}
                  onChange={(e) => setClinicAddressesText(e.target.value)}
                  className="min-h-[80px] w-full rounded-[10px] border border-border-input px-3 py-2 text-[14px] resize-none"
                />
              </FormField>
              <label className="flex items-center gap-2 text-[14px]">
                <input
                  type="checkbox"
                  checked={homeVisits}
                  onChange={(e) => setHomeVisits(e.target.checked)}
                  className="size-4"
                />
                {t("homeVisits")}
              </label>
              <FormField label={t("labelBio")} htmlFor="bio">
                <textarea
                  id="bio"
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  className="min-h-[120px] w-full rounded-[10px] border border-border-input px-3 py-2 text-[14px] resize-none"
                />
              </FormField>
            </div>

            {practitioner.documents.length > 0 && (
              <div className="mt-6">
                <h2 className="text-[16px] font-semibold text-black mb-3">{t("documentsTitle")}</h2>
                <ul className="flex flex-col gap-2">
                  {practitioner.documents.map((d, i) => (
                    <li key={i}>
                      <a href={d.url} target="_blank" rel="noreferrer" className="text-primary underline text-[14px]">
                        {d.name}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* T80 — editable at any status, not only while pending */}
            <div className="mt-6 flex justify-start">
              <Button
                onClick={handleSaveProfile}
                disabled={isSubmitting}
                variant="secondary"
                className="bg-[#f4f7f7]"
              >
                {isSubmitting ? <Spinner size="sm" /> : t("saveDetails")}
              </Button>
            </div>
          </div>

          {/* #23 — treatment-type blocks awaiting review (the pending hub's
              certificate and invoice items link here, to #treatment-types). */}
          <div className="mt-4">
            <TreatmentTypesReviewPanel practitionerId={practitioner.id} />
          </div>

          {/* T80 — identity, taxonomy and business details */}
          <div className="mt-4">
            <AdminPractitionerEditPanel
              practitionerId={practitioner.id}
              currentName={practitioner.name}
              onSaved={() => void refetch()}
            />
          </div>

          {/* Admin requirements 2026-09 — linked treatments and patients */}
          <div className="mt-4">
            <PractitionerActivityPanel practitionerId={practitioner.id} />
          </div>
        </div>

        <div className="w-full lg:w-[350px] shrink-0">
          {isPending && (
            <div className="rounded-[12px] border border-border bg-white p-6 mb-4">
              <h2 className="text-[18px] font-semibold text-black mb-2">{t("reviewTitle")}</h2>
              <p className="text-[13px] text-muted-foreground mb-4">
                {t("reviewNote")}
              </p>
              <Button onClick={handleApprove} disabled={isSubmitting} className="w-full mb-3 bg-accent text-black">
                {isSubmitting ? <Spinner size="sm" /> : t("approvePractitioner")}
              </Button>
              <textarea
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder={t("rejectReasonPlaceholder")}
                dir={practitioner.readsLocale === "en" ? "ltr" : "rtl"}
                className="w-full min-h-[80px] rounded-[10px] border border-border-input px-3 py-2 text-[14px] resize-none mb-2"
              />
              {/* The therapist gets this text verbatim, so say which language
                  they read rather than leaving the admin to guess. */}
              <p className="mb-3 text-[13px] text-muted-foreground">
                {t("rejectReasonLanguageHint", {
                  language: t(`language.${practitioner.readsLocale}`),
                })}
              </p>
              <Button onClick={handleReject} disabled={isSubmitting} variant="destructive" className="w-full">
                {t("rejectPractitioner")}
              </Button>
            </div>
          )}

          {practitioner.rejectionReason && (
            <div className="rounded-[12px] border border-destructive/30 bg-red-50 p-4">
              <p className="text-[14px] font-medium text-destructive mb-1">{t("rejectionReasonHeading")}</p>
              <p className="text-[14px] text-black">{practitioner.rejectionReason}</p>
            </div>
          )}

          {/* Agreement §3.1–3.2 — packages / private tracks */}
          <div className="mt-4">
            <TracksPanel practitionerId={practitioner.id} />
          </div>

          {/* Agreement §7.5 — offsets against this therapist's payouts */}
          <div className="mt-4">
            <PayoutOffsetsPanel practitionerId={practitioner.id} practitionerName={practitioner.name} />
          </div>

          {/* Agreement §18.2 — suspending a therapist */}
          <div className="mt-4">
            <SuspensionPanel practitionerId={practitioner.id} practitionerName={practitioner.name} />
          </div>

          {/* Admin requirements 2026-09 — removing a therapist */}
          <div className="mt-4 rounded-[12px] border border-border bg-white p-6">
            <h2 className="text-[18px] font-semibold text-black mb-2">{tPanel("accountTitle")}</h2>
            <p className="text-[13px] text-muted-foreground mb-3">
              {practitioner.isRemoved ? tPanel("removedNote") : tPanel("removeNote")}
            </p>
            <Button
              type="button"
              variant={practitioner.isRemoved ? "secondary" : "destructive"}
              className="w-full"
              onClick={() => setConfirmRemove(true)}
            >
              {practitioner.isRemoved ? tPanel("restore") : tPanel("remove")}
            </Button>
          </div>
          <ConfirmDialog
            open={confirmRemove}
            onOpenChange={setConfirmRemove}
            title={practitioner.isRemoved ? tPanel("restore") : tPanel("removeConfirmTitle")}
            description={
              practitioner.isRemoved
                ? tPanel("restoreConfirmBody", { name: practitioner.name })
                : tPanel("removeConfirmBody", { name: practitioner.name })
            }
            confirmLabel={practitioner.isRemoved ? tPanel("restore") : tPanel("remove")}
            onConfirm={handleRemoveToggle}
            destructive={!practitioner.isRemoved}
          />
        </div>
      </div>
    </div>
  );
}
