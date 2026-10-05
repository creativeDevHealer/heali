"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { ISRAEL_CITIES } from "@/lib/constants/israel-cities";
import { Upload } from "lucide-react";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { FormField } from "@/components/ui/form-field";
import { PAGE_BODY_Y, PAGE_CONTAINER } from "@/components/shared/page-container";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import { changePatientPassword, updatePatientProfile, type PatientProfileUpdate } from "./actions";

interface PatientProfile {
  name: string;
  email: string;
  phone: string;
  city: string;
  gender: "male" | "female" | "other" | "";
  dateOfBirth: string;
  profilePhotoUrl: string;
}

// `value` is the persisted patient_profiles.gender value — never translated.
// `labelKey` resolves against the `authPages` namespace, the same wording the
// registration form uses for these three options.
const GENDER_OPTIONS = [
  { value: "female", labelKey: "genderFemale" },
  { value: "male", labelKey: "genderMale" },
  { value: "other", labelKey: "genderOther" },
] as const;

export default function PatientProfilePage() {
  const t = useTranslations("patient.profile");
  const tAuth = useTranslations("authPages");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const queryClient = useQueryClient();
  const [avatarUrl, setAvatarUrl] = useState("");
  // #48 — editable copy of the details. Null until the user starts editing, so
  // the rendered value falls back to the freshly-fetched profile.
  const [draft, setDraft] = useState<PatientProfileUpdate | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);

  // Password
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const { data: profile, isLoading, isError, refetch } = useQuery({
    queryKey: ["patient-profile"],
    queryFn: async (): Promise<PatientProfile | null> => {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return null;
      const { data: userData } = await supabase.from("users").select("full_name, email").eq("id", user.id).single();
      const { data: patientProfile } = await supabase.from("patient_profiles").select("*").eq("user_id", user.id).single();
      return {
        name: userData?.full_name ?? "",
        email: userData?.email ?? "",
        phone: patientProfile?.phone ?? "",
        city: patientProfile?.city ?? "",
        gender: (patientProfile?.gender as PatientProfile["gender"]) ?? "",
        dateOfBirth: patientProfile?.date_of_birth ?? "",
        profilePhotoUrl: patientProfile?.profile_photo_url ?? "",
      };
    },
  });

  // Derive rather than sync in an effect: an untouched form always reflects
  // the latest fetched profile, and editing switches to the draft.
  const form: PatientProfileUpdate = draft ?? {
    fullName: profile?.name ?? "",
    phone: profile?.phone ?? "",
    city: profile?.city ?? "",
    gender: profile?.gender ?? "",
  };

  const handleSaveProfile = async () => {
    if (!draft) return;
    setIsSaving(true);
    const result = await updatePatientProfile(draft);
    setIsSaving(false);
    if (result.success) {
      toast.success(t("detailsUpdated"));
      setDraft(null);
      queryClient.invalidateQueries({ queryKey: ["patient-profile"] });
    } else {
      toast.error(result.error ?? tCommon("error"));
    }
  };

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploadingAvatar(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch("/api/upload-avatar", { method: "POST", body: formData });
      const data = await res.json();
      if (res.ok && data.url) {
        setAvatarUrl(data.url);
        toast.success(t("photoUpdated"));
      } else {
        // The route explains a refused file (type or size) in the reader's
        // language; anything else falls back to the generic message.
        toast.error(data.error ?? t("photoUploadFailed"));
      }
    } catch {
      toast.error(t("photoUploadFailed"));
    }
    setIsUploadingAvatar(false);
  };

  // PRD §12.1 — the current password is verified on the server before the new
  // one is set (it used to be collected and ignored). Nothing cached depends on
  // the password, so there is no optimistic state to write or roll back.
  const changePassword = useMutation({
    mutationFn: () => changePatientPassword(currentPassword, newPassword),
    onSuccess: (result) => {
      if (!result.success) {
        toast.error(result.error ?? tCommon("error"));
        return;
      }
      toast.success(t("passwordChanged"));
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
    },
    onError: () => toast.error(tCommon("error")),
  });
  const isChangingPw = changePassword.isPending;

  const handleChangePassword = () => {
    if (newPassword.length < 8) { toast.error(tErrors("passwordTooShort")); return; }
    if (newPassword !== confirmPassword) { toast.error(tErrors("passwordsDoNotMatch")); return; }
    changePassword.mutate();
  };

  if (isLoading) return <div className="flex min-h-[60vh] items-center justify-center"><Spinner /></div>;
  if (isError)
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3">
        <p className="text-[15px] text-muted-foreground">{t("loadError")}</p>
        <Button onClick={() => void refetch()} variant="secondary" className="bg-[#f4f7f7]">{t("retry")}</Button>
      </div>
    );
  if (!profile) return <div className="flex min-h-[60vh] items-center justify-center text-muted-foreground">{t("notFound")}</div>;

  return (
    <div className={`min-h-screen bg-background ${PAGE_CONTAINER}`}>
      <div className={`w-full max-w-[1100px] me-auto ${PAGE_BODY_Y}`}>
        <h1 className="text-[28px] md:text-[36px] font-bold text-black mb-8">{t("title")}</h1>

        <div className="flex flex-col lg:flex-row gap-8">
          {/* Left column — avatar + basic info */}
          <div className="w-full lg:w-[300px] shrink-0">
            <div className="rounded-[12px] border border-border bg-white p-6 flex flex-col items-center">
              {/* Avatar upload */}
              <label className="relative size-[144px] rounded-[8px] bg-[#f4f7f7] border border-[rgba(177,181,185,0.25)] flex items-center justify-center cursor-pointer group mb-4 overflow-hidden">
                {avatarUrl || profile.profilePhotoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={avatarUrl || profile.profilePhotoUrl} alt="" className="w-full h-full object-cover" />
                ) : (
                  <Upload className="size-8 text-muted-foreground" />
                )}
                <div className="absolute inset-0 bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                  {isUploadingAvatar ? <Spinner size="sm" className="border-white/30 border-t-white" /> : <Upload className="size-6 text-white" />}
                </div>
                <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={handleAvatarUpload} disabled={isUploadingAvatar} />
              </label>
              <Button variant="secondary" className="bg-white border border-black text-[14px] w-[141px]" onClick={() => document.querySelector<HTMLInputElement>('input[type=file]')?.click()}>
                {t("uploadPhoto")}
              </Button>

              {/* #48 — these were read-only text; now editable, plus the
                  city / phone / gender fields the note adds. */}
              <div className="mt-6 w-full flex flex-col gap-4">
                <FormField label={tAuth("fullNameLabel")} htmlFor="patientName">
                  <Input
                    id="patientName"
                    value={form.fullName}
                    onChange={(e) => setDraft({ ...form, fullName: e.target.value })}
                    placeholder={tAuth("typeHerePlaceholder")}
                  />
                </FormField>
                <FormField label={tAuth("emailLabel")} htmlFor="patientEmail">
                  {/* Not editable — it's the auth identity (see actions.ts) */}
                  <div className="h-[48px] rounded-[10px] border border-border-input bg-[#f9f9f9] px-3 flex items-center text-[14px] text-black">
                    {profile.email}
                  </div>
                </FormField>
                <FormField label={tAuth("phoneLabel")} htmlFor="patientPhone">
                  <Input
                    id="patientPhone"
                    type="tel"
                    value={form.phone}
                    onChange={(e) => setDraft({ ...form, phone: e.target.value })}
                    placeholder={tAuth("typeHerePlaceholder")}
                  />
                </FormField>
                <FormField label={tAuth("cityLabel")} htmlFor="patientCity">
                  <Input
                    id="patientCity"
                    list="patientCityOptions"
                    autoComplete="off"
                    value={form.city}
                    onChange={(e) => setDraft({ ...form, city: e.target.value })}
                    placeholder={tAuth("typeHerePlaceholder")}
                  />
                  {/* Suggestions from the fixed list; the server keeps only a listed city. */}
                  <datalist id="patientCityOptions">
                    {ISRAEL_CITIES.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                </FormField>
                <FormField label={tAuth("genderLabel")} htmlFor="patientGender">
                  <div className="flex gap-2">
                    {GENDER_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setDraft({ ...form, gender: opt.value })}
                        className={`flex-1 rounded-[10px] border px-3 py-2.5 text-[14px] transition-colors ${
                          form.gender === opt.value
                            ? "border-primary bg-primary/5 font-medium text-primary"
                            : "border-border-input bg-white text-foreground hover:border-primary/40"
                        }`}
                      >
                        {tAuth(opt.labelKey)}
                      </button>
                    ))}
                  </div>
                </FormField>
              </div>
            </div>
          </div>

          {/* Right column — password change */}
          <div className="flex-1">
            <div className="rounded-[12px] border border-border bg-white p-6">
              <h2 className="text-[22px] font-medium text-black mb-6">{t("changePasswordTitle")}</h2>

              <div className="flex flex-col gap-4 max-w-[400px]">
                <FormField label={t("currentPassword")} htmlFor="curPw">
                  <PasswordInput id="curPw" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} placeholder={tAuth("typeHerePlaceholder")} />
                </FormField>
                <FormField label={t("newPassword")} htmlFor="newPw">
                  <PasswordInput id="newPw" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder={tAuth("typeHerePlaceholder")} />
                </FormField>
                <FormField label={t("confirmNewPassword")} htmlFor="confPw">
                  <PasswordInput id="confPw" autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder={tAuth("typeHerePlaceholder")} />
                </FormField>

                <button
                  onClick={handleChangePassword}
                  disabled={isChangingPw}
                  className="text-[16px] text-primary font-medium self-start hover:underline mt-1"
                >
                  {isChangingPw ? t("updatingPassword") : t("changePasswordAction")}
                </button>
              </div>
            </div>

            {/* Save / Cancel */}
            <div className="flex gap-3 mt-6">
              <Button
                className="w-[136px] bg-accent text-black"
                disabled={isSaving || !draft}
                onClick={handleSaveProfile}
              >
                {isSaving ? <Spinner size="sm" /> : t("saveChanges")}
              </Button>
              <Button
                variant="secondary"
                className="w-[136px] bg-[#f4f7f7]"
                disabled={isSaving || !draft}
                onClick={() => setDraft(null)}
              >
                {t("cancelChanges")}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
