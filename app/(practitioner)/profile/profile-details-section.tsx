"use client";

import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Check, Home, MapPin, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Spinner } from "@/components/ui/spinner";
import { FormField } from "@/components/ui/form-field";
import { ClinicAddressField } from "@/components/shared/clinic-address-field";
import { ISRAEL_CITIES } from "@/lib/constants/israel-cities";
import { cn } from "@/lib/utils";
import {
  AVAILABLE_LANGUAGES,
  useLanguageLabel,
} from "@/app/(practitioner)/practitioner-onboarding/_steps/step-languages";
import {
  fetchProfileDetails,
  updateProfileDetails,
  type ClinicDraft,
  type ProfileDetails,
  type ProfileDetailsPatch,
} from "./details-actions";

/** Nested under the page's key, so its invalidation refreshes this too. */
export const PROFILE_DETAILS_KEY = ["practitioner-profile", "details"];

const MIN_BIO = 50;

const readOnlyBox =
  "min-h-[48px] rounded-[10px] border border-border-input bg-[#f9f9f9] px-3 py-3 text-[14px] text-black break-words";

/**
 * Save one card's fields with the details shown at once — the card closes and
 * shows the new values; a refusal restores just those fields and reopens the
 * card with what was typed. Each card has its own mutation, so the rollback
 * touches only the fields that card sent.
 */
function useSaveDetails(reopen: () => void) {
  const t = useTranslations("profileEdit");
  const queryClient = useQueryClient();

  const restore = (patch: ProfileDetailsPatch, previous?: ProfileDetails | null) => {
    if (!previous) return;
    const keys = Object.keys(patch) as (keyof ProfileDetailsPatch)[];
    const back = Object.fromEntries(keys.map((k) => [k, previous[k]])) as ProfileDetailsPatch;
    queryClient.setQueryData<ProfileDetails | null>(PROFILE_DETAILS_KEY, (old) =>
      old ? { ...old, ...back } : old
    );
  };

  return useMutation({
    mutationFn: (patch: ProfileDetailsPatch) => updateProfileDetails(patch),
    onMutate: async (patch) => {
      await queryClient.cancelQueries({ queryKey: PROFILE_DETAILS_KEY });
      const previous = queryClient.getQueryData<ProfileDetails | null>(PROFILE_DETAILS_KEY);
      queryClient.setQueryData<ProfileDetails | null>(PROFILE_DETAILS_KEY, (old) =>
        old ? { ...old, ...patch } : old
      );
      return { previous };
    },
    onError: (err, patch, context) => {
      console.error("[updateProfileDetails]", err);
      restore(patch, context?.previous);
      toast.error(t("errors.saveFailed"));
      reopen();
    },
    onSuccess: (result, patch, context) => {
      if (!result.success) {
        restore(patch, context?.previous);
        toast.error(result.error ?? t("errors.saveFailed"));
        reopen();
        return;
      }
      // Only this query: the page's own profile query re-seeds its business
      // form whenever it changes, which would wipe unsaved bank edits on the
      // other tab. Nothing on the page reads these fields from it any more.
      if (result.details) {
        queryClient.setQueryData<ProfileDetails | null>(PROFILE_DETAILS_KEY, result.details);
      }
      toast.success(
        context?.previous?.verificationStatus === "approved" ? t("savedLive") : t("saved")
      );
    },
  });
}

/**
 * One section of the personal details: title on the right, "עריכה" on the
 * left (RTL — first in DOM is the visual right), view or form below.
 */
function SectionCard({
  title,
  editing,
  onEdit,
  disabled,
  children,
}: {
  title: string;
  editing: boolean;
  onEdit: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  const t = useTranslations("profileEdit");
  return (
    <div className="flex flex-col gap-3 rounded-[12px] border border-border-input bg-white p-3 sm:p-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="min-w-0 text-[16px] font-medium text-black">{title}</h3>
        {!editing && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onEdit}
            disabled={disabled}
            aria-label={`${t("edit")} — ${title}`}
          >
            <Pencil className="size-3.5" aria-hidden />
            {t("edit")}
          </Button>
        )}
      </div>
      {children}
    </div>
  );
}

/** Save / cancel under an open card. Save first in DOM = visual right. */
function EditActions({
  onSave,
  onCancel,
  disabled,
}: {
  onSave: () => void;
  onCancel: () => void;
  disabled?: boolean;
}) {
  const t = useTranslations("profileEdit");
  return (
    <div className="flex flex-wrap gap-2">
      <Button type="button" onClick={onSave} disabled={disabled} className="flex-1 bg-accent text-black sm:flex-none sm:min-w-[120px]">
        {t("save")}
      </Button>
      <Button type="button" variant="secondary" onClick={onCancel} className="flex-1 bg-[#f4f7f7] sm:flex-none sm:min-w-[120px]">
        {t("cancel")}
      </Button>
    </div>
  );
}

// ── Contact ───────────────────────────────────────────────────────────────

function ContactCard({
  details,
  name,
  email,
  onRequestChange,
}: {
  details: ProfileDetails;
  name: string;
  email: string;
  onRequestChange: () => void;
}) {
  const t = useTranslations("profileEdit");
  const tProfile = useTranslations("practitioner.profile");
  const [editing, setEditing] = useState(false);
  const [phone, setPhone] = useState("");
  const save = useSaveDetails(() => setEditing(true));

  return (
    <SectionCard
      title={t("contactTitle")}
      editing={editing}
      onEdit={() => {
        setPhone(details.phone);
        setEditing(true);
      }}
    >
      <FormField label={tProfile("fullName")}>
        <div className={readOnlyBox}>{name || "—"}</div>
      </FormField>
      <FormField label={tProfile("email")}>
        <div className={readOnlyBox}>{email || "—"}</div>
      </FormField>
      {/* Name and email aren't the therapist's to change here: the name is
          what admin verified against the certificates, the email is the
          login. They keep the request-to-admin path. */}
      <div className="flex flex-col items-start gap-1">
        <p className="text-[13px] text-muted-foreground">{t("nameEmailLocked")}</p>
        <button
          type="button"
          onClick={onRequestChange}
          className="text-[13px] font-medium text-primary hover:underline"
        >
          {t("requestNameChange")}
        </button>
      </div>
      <FormField label={tProfile("phone")} htmlFor="profile-phone">
        {editing ? (
          <Input
            id="profile-phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder={tProfile("typeHerePlaceholder")}
          />
        ) : (
          // The number reads left-to-right; the box keeps the page's alignment.
          <div className={readOnlyBox}>
            <span dir="ltr">{details.phone || "—"}</span>
          </div>
        )}
      </FormField>
      {editing && (
        <EditActions
          disabled={save.isPending || phone.replace(/\D/g, "").length < 9}
          onCancel={() => setEditing(false)}
          onSave={() => {
            setEditing(false);
            save.mutate({ phone });
          }}
        />
      )}
    </SectionCard>
  );
}

// ── Location ──────────────────────────────────────────────────────────────

function LocationCard({ details }: { details: ProfileDetails }) {
  const t = useTranslations("profileEdit");
  const tReg = useTranslations("registerPractitioner");
  const [editing, setEditing] = useState(false);
  const [clinics, setClinics] = useState<ClinicDraft[]>([]);
  const [homeVisits, setHomeVisits] = useState(false);
  const save = useSaveDetails(() => setEditing(true));

  const open = () => {
    setClinics(details.clinics.length > 0 ? details.clinics : [{ city: "", street: "" }]);
    setHomeVisits(details.homeVisits);
    setEditing(true);
  };
  const update = (index: number, patch: Partial<ClinicDraft>) =>
    setClinics((prev) =>
      prev.map((c, i) => {
        if (i !== index) return c;
        // A typed city or street (fallback mode) no longer matches the saved
        // Places pin; drop it rather than pin the new address at the old spot.
        // A Places pick always sends its own lat/lng.
        if (!("lat" in patch) && ("city" in patch || "street" in patch)) {
          return { city: c.city, street: c.street, ...patch, lat: undefined, lng: undefined };
        }
        return { ...c, ...patch };
      })
    );
  const filled = clinics.filter((c) => c.city.trim());
  const canSave = filled.length > 0 || homeVisits;

  return (
    <SectionCard title={t("locationTitle")} editing={editing} onEdit={open}>
      {editing ? (
        <div className="flex flex-col gap-3">
          {clinics.map((clinic, index) => (
            <div
              key={index}
              className="flex flex-col gap-2 rounded-[10px] border border-border-input bg-[#fafafa] p-3"
            >
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-medium text-muted-foreground">
                  {tReg("clinicNumber", { number: index + 1 })}
                </span>
                {clinics.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setClinics((prev) => prev.filter((_, i) => i !== index))}
                    className="text-muted-foreground hover:text-destructive"
                    aria-label={tReg("removeClinic")}
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </button>
                )}
              </div>
              {/* The registration field (#7): Google Places when configured,
                  the fixed city list until then; street optional. */}
              <ClinicAddressField
                value={clinic}
                onChange={(patch) => update(index, patch)}
                fallbackCities={ISRAEL_CITIES}
                excludeCities={clinics.filter((_, i) => i !== index).map((c) => c.city)}
                inputId={`profile-clinic-${index}-city`}
                cityPlaceholder={tReg("cityPlaceholder")}
                streetPlaceholder={tReg("streetPlaceholder")}
              />
            </div>
          ))}
          <button
            type="button"
            onClick={() => setClinics((prev) => [...prev, { city: "", street: "" }])}
            className="flex items-center justify-center gap-2 rounded-[10px] border border-dashed border-primary/40 bg-primary/5 px-4 py-3 text-[14px] font-medium text-primary transition-colors hover:bg-primary/10"
          >
            <Plus className="size-4" aria-hidden />
            {tReg("addAnotherClinic")}
          </button>
          <label className="flex cursor-pointer items-center gap-3 rounded-[10px] border border-border-input bg-white px-4 py-3">
            <input
              type="checkbox"
              checked={homeVisits}
              onChange={(e) => setHomeVisits(e.target.checked)}
              className="size-4 shrink-0 accent-primary"
            />
            <span className="text-[14px] text-foreground">{tReg("homeVisits")}</span>
          </label>
          {!canSave && <p className="text-[13px] text-destructive">{t("errors.locationRequired")}</p>}
          <EditActions
            disabled={save.isPending || !canSave}
            onCancel={() => setEditing(false)}
            onSave={() => {
              setEditing(false);
              save.mutate({ clinics: filled, homeVisits });
            }}
          />
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {details.clinics.length > 0 ? (
            <ul className="flex flex-col gap-1.5">
              {details.clinics.map((c, i) => (
                <li key={`${c.city}-${i}`} className="flex min-w-0 items-start gap-2 text-[14px] text-black">
                  <MapPin className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                  <span className="min-w-0 break-words">{c.street ? `${c.city} - ${c.street}` : c.city}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[14px] text-muted-foreground">{t("noClinics")}</p>
          )}
          <p className="flex items-center gap-2 text-[14px] text-black">
            <Home className="size-4 shrink-0 text-primary" aria-hidden />
            {details.homeVisits ? t("homeVisitsYes") : t("homeVisitsNo")}
          </p>
        </div>
      )}
    </SectionCard>
  );
}

// ── Languages ─────────────────────────────────────────────────────────────

function LanguagesCard({ details }: { details: ProfileDetails }) {
  const t = useTranslations("profileEdit");
  const labelFor = useLanguageLabel();
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const save = useSaveDetails(() => setEditing(true));

  // A language an admin typed in that isn't on the list stays selectable.
  const options = [
    ...AVAILABLE_LANGUAGES.map((l) => l.value as string),
    ...details.languages.filter((l) => !AVAILABLE_LANGUAGES.some((a) => a.value === l)),
  ];
  const toggle = (lang: string) =>
    setSelected((prev) => (prev.includes(lang) ? prev.filter((l) => l !== lang) : [...prev, lang]));

  return (
    <SectionCard
      title={t("languagesTitle")}
      editing={editing}
      onEdit={() => {
        setSelected(details.languages);
        setEditing(true);
      }}
    >
      {editing ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-2" role="group" aria-label={t("languagesTitle")}>
            {options.map((lang) => {
              const on = selected.includes(lang);
              return (
                <button
                  key={lang}
                  type="button"
                  onClick={() => toggle(lang)}
                  aria-pressed={on}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[14px] transition-colors",
                    on
                      ? "border-primary bg-primary/10 font-medium text-primary"
                      : "border-border-input bg-white text-foreground hover:border-primary/40"
                  )}
                >
                  {on && <Check className="size-3.5" aria-hidden />}
                  {labelFor(lang)}
                </button>
              );
            })}
          </div>
          {selected.length === 0 && (
            <p className="text-[13px] text-destructive">{t("errors.languagesRequired")}</p>
          )}
          <EditActions
            disabled={save.isPending || selected.length === 0}
            onCancel={() => setEditing(false)}
            onSave={() => {
              setEditing(false);
              save.mutate({ languages: selected });
            }}
          />
        </div>
      ) : details.languages.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {details.languages.map((lang) => (
            <span key={lang} className="rounded-full bg-primary/10 px-3 py-0.5 text-[13px] text-primary">
              {labelFor(lang)}
            </span>
          ))}
        </div>
      ) : (
        <p className="text-[14px] text-muted-foreground">—</p>
      )}
    </SectionCard>
  );
}

// ── About ─────────────────────────────────────────────────────────────────

function AboutCard({ details }: { details: ProfileDetails }) {
  const t = useTranslations("profileEdit");
  const tOnboarding = useTranslations("onboarding.practitioner");
  const [editing, setEditing] = useState(false);
  const [bio, setBio] = useState("");
  const [certification, setCertification] = useState("");
  const save = useSaveDetails(() => setEditing(true));

  const bioOk = bio.trim().length >= MIN_BIO;
  const certificationOk = certification.trim().length > 0;

  return (
    <SectionCard
      title={t("aboutTitle")}
      editing={editing}
      onEdit={() => {
        setBio(details.bio);
        setCertification(details.certificationDescription);
        setEditing(true);
      }}
    >
      <FormField label={tOnboarding("aboutLabel")} htmlFor="profile-bio">
        {editing ? (
          <>
            <Textarea
              id="profile-bio"
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              maxLength={3000}
              className="min-h-[160px] text-[15px]"
              aria-invalid={!bioOk}
            />
            <span className={cn("text-[12px]", bioOk ? "text-muted-foreground" : "text-destructive")}>
              {t("bioCount", { count: bio.trim().length, min: MIN_BIO })}
            </span>
          </>
        ) : (
          <div className={`${readOnlyBox} whitespace-pre-line`}>{details.bio || "—"}</div>
        )}
      </FormField>
      <FormField label={tOnboarding("certificationLabel")} htmlFor="profile-certification">
        {editing ? (
          <Textarea
            id="profile-certification"
            value={certification}
            onChange={(e) => setCertification(e.target.value)}
            maxLength={2000}
            className="min-h-[100px] text-[15px]"
            aria-invalid={!certificationOk}
          />
        ) : (
          <div className={`${readOnlyBox} whitespace-pre-line`}>
            {details.certificationDescription || "—"}
          </div>
        )}
      </FormField>
      {editing && (
        <EditActions
          disabled={save.isPending || !bioOk || !certificationOk}
          onCancel={() => setEditing(false)}
          onSave={() => {
            setEditing(false);
            save.mutate({ bio, certificationDescription: certification });
          }}
        />
      )}
    </SectionCard>
  );
}

/**
 * The personal-details half of the profile, every part editable in place —
 * client notes 2026-10-25 ("I didn't see where a practitioner edits their
 * details: location … content"). Which edits go live and which need approval
 * is decided in ./details-actions.ts; the notice at the top says so.
 */
export function ProfileDetailsSection({
  name,
  email,
  onRequestChange,
}: {
  name: string;
  email: string;
  onRequestChange: () => void;
}) {
  const t = useTranslations("profileEdit");
  const { data: details, isLoading } = useQuery({
    queryKey: PROFILE_DETAILS_KEY,
    queryFn: fetchProfileDetails,
  });

  if (isLoading) return <Spinner />;
  if (!details) return null;

  return (
    <div className="flex flex-col gap-4">
      <p className="rounded-[10px] bg-muted px-4 py-3 text-[13px] text-foreground">
        {details.verificationStatus === "approved" ? t("liveNoticeApproved") : t("liveNoticeDraft")}
      </p>
      <ContactCard details={details} name={name} email={email} onRequestChange={onRequestChange} />
      <LocationCard details={details} />
      <LanguagesCard details={details} />
      <AboutCard details={details} />
    </div>
  );
}
