"use client";

/* eslint-disable react-hooks/set-state-in-effect */

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Link2, Trash2, Upload } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { FormField } from "@/components/ui/form-field";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { toast } from "sonner";
import {
  TreatmentTypesEditor,
  useTreatmentTypeData,
  toPayload,
} from "@/components/practitioner/treatment-types-editor";
import {
  saveTreatmentTypes,
  savePackageModel,
  fetchPackageSessionPayout,
} from "@/app/(practitioner)/practitioner-onboarding/actions";
import {
  fetchProfileData,
  updatePrice,
  updatePassword,
  uploadAvatar,
  joinHealiPackages,
  updateBankDetails,
} from "./actions";

export default function PractitionerProfilePage() {
  const t = useTranslations("practitioner.profile");
  const tPractitioner = useTranslations("practitioner");
  const tErrors = useTranslations("errors");
  const tPlus = useTranslations("adminPlus");
  const [activeTab, setActiveTab] = useState<"business" | "personal">("business");
  // #43-46 — shared block editor state.
  const {
    blocks,
    setBlocks,
    domains,
    specialties,
    isLoading: typesLoading,
  } = useTreatmentTypeData();
  const [packageEnabled, setPackageEnabled] = useState(false);
  const [packagePayout, setPackagePayout] = useState(150);
  const [vatStatus, setVatStatus] = useState("");
  const [businessNumber, setBusinessNumber] = useState("");
  const [isSavingBusiness, setIsSavingBusiness] = useState(false);
  const [price, setPrice] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [showJoinPackagesDialog, setShowJoinPackagesDialog] = useState(false);
  const [isJoiningPackages, setIsJoiningPackages] = useState(false);

  // Avatar
  const [avatarUrl, setAvatarUrl] = useState("");
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);

  // Bank details
  const [bankName, setBankName] = useState("");
  const [bankAccountNumber, setBankAccountNumber] = useState("");
  const [bankBranchNumber, setBankBranchNumber] = useState("");
  const [bankNumber, setBankNumber] = useState("");

  // Password change
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isChangingPassword, setIsChangingPassword] = useState(false);

  const { data: profile, isLoading, isError, refetch } = useQuery({
    queryKey: ["practitioner-profile"],
    queryFn: fetchProfileData,
  });

  // Seed editable form state from the loaded profile (re-seeds after refetch,
  // e.g. once the practitioner joins Heali packages).
  useEffect(() => {
    if (profile) {
      setPrice(String(profile.price));
      setAvatarUrl(profile.profilePhotoUrl);
      setBankName(profile.bankName);
      setBankAccountNumber(profile.bankAccountNumber);
      setBankBranchNumber(profile.bankBranchNumber);
      setBankNumber(profile.bankNumber);
      setVatStatus(profile.vatStatus);
      setBusinessNumber(profile.businessNumber);
      setPackageEnabled(profile.packageModelEnabled);
    }
  }, [profile]);

  useEffect(() => {
    void fetchPackageSessionPayout().then(setPackagePayout);
  }, []);

  /**
   * #49 — one save commits everything on the page: treatment-type edits, bank
   * details, VAT status and the package toggle. Anything needing approval is
   * submitted as part of it.
   */
  const handleSaveBusiness = async () => {
    setIsSavingBusiness(true);
    await savePackageModel(packageEnabled);
    const blocksResult = await saveTreatmentTypes(toPayload(blocks));
    if (!blocksResult.success) {
      setIsSavingBusiness(false);
      toast.error(blocksResult.error ?? t("saveError"));
      return;
    }
    const bankResult = await updateBankDetails({
      bankName,
      bankAccountNumber,
      bankBranchNumber,
      bankNumber,
      vatStatus,
      businessNumber,
    });
    setIsSavingBusiness(false);
    if (bankResult.success) toast.success(t("savedPendingApproval"));
    else toast.error(bankResult.error ?? t("saveError"));
  };


  const handleResetBank = () => {
    if (!profile) return;
    setBankName(profile.bankName);
    setBankAccountNumber(profile.bankAccountNumber);
    setBankBranchNumber(profile.bankBranchNumber);
    setBankNumber(profile.bankNumber);
  };

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploadingAvatar(true);
    try {
      const reader = new FileReader();
      reader.onload = async () => {
        const result = reader.result as string;
        const base64 = result.split(",")[1];
        const ext = file.name.split(".").pop() ?? "jpg";
        const res = await uploadAvatar(base64, ext, file.type);
        if (res.success && res.url) {
          setAvatarUrl(res.url);
          toast.success(t("avatarUpdated"));
        } else {
          toast.error(res.error ?? t("avatarUploadError"));
        }
        setIsUploadingAvatar(false);
      };
      reader.readAsDataURL(file);
    } catch {
      toast.error(t("avatarUploadError"));
      setIsUploadingAvatar(false);
    }
  };

  const handleSavePrice = async () => {
    setIsSaving(true);
    const result = await updatePrice(price);
    if (result.success) toast.success(t("priceUpdated"));
    else toast.error(result.error);
    setIsSaving(false);
  };

  const handleJoinPackages = async () => {
    setIsJoiningPackages(true);
    const result = await joinHealiPackages();
    if (result.success) {
      toast.success(t("joinedPackages"));
      // Reload profile so the CTA disappears and the new pricing model
      // shows in the form. The seeding effect re-applies the new price.
      void refetch();
    } else {
      toast.error(result.error);
    }
    setIsJoiningPackages(false);
    setShowJoinPackagesDialog(false);
  };

  const handleChangePassword = async () => {
    if (newPassword.length < 8) { toast.error(t("newPasswordTooShort")); return; }
    if (newPassword !== confirmPassword) { toast.error(tErrors("passwordsDoNotMatch")); return; }
    setIsChangingPassword(true);
    const result = await updatePassword(currentPassword, newPassword);
    if (result.success) {
      toast.success(t("passwordChanged"));
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
    } else {
      toast.error(result.error);
    }
    setIsChangingPassword(false);
  };

  if (isLoading) {
    return <div className="flex min-h-[60vh] items-center justify-center"><Spinner /></div>;
  }

  if (isError) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3">
        <p className="text-[15px] text-muted-foreground">{t("loadError")}</p>
        <Button onClick={() => void refetch()} variant="secondary" className="bg-[#f4f7f7]">{t("retry")}</Button>
      </div>
    );
  }

  if (!profile) {
    return <div className="flex min-h-[60vh] items-center justify-center text-muted-foreground">{t("notFound")}</div>;
  }

  return (
    <div className="mx-auto max-w-[1100px] px-4 md:px-[50px] py-6 md:py-10">
      <h1 className="text-[28px] md:text-[36px] font-bold text-black mb-6">{tPractitioner("myProfile")}</h1>

      {/* Tab switcher */}
      <div className="flex rounded-[10px] bg-white p-[6px] mb-8 w-full max-w-[567px]">
        <button
          onClick={() => setActiveTab("business")}
          className={`flex-1 py-2.5 rounded-[8px] text-[18px] transition-colors ${
            activeTab === "business" ? "bg-accent font-normal text-black" : "font-light text-black"
          }`}
        >
          {t("businessDetails")}
        </button>
        <button
          onClick={() => setActiveTab("personal")}
          className={`flex-1 py-2.5 rounded-[8px] text-[18px] transition-colors ${
            activeTab === "personal" ? "bg-accent font-normal text-black" : "font-light text-black"
          }`}
        >
          {t("personalDetails")}
        </button>
      </div>

      {/* ═══ BUSINESS TAB ═══ */}
      {activeTab === "business" && (
        <div className="flex flex-col lg:flex-row gap-8">
          {/* Right column — business form */}
          <div className="flex-1 max-w-[499px]">
            <div className="rounded-[12px] border border-border bg-white p-6">
              <h2 className="text-[22px] font-semibold text-black mb-6">{t("businessDetails")}</h2>

              <div className="flex flex-col gap-5">
                {/* #43-46 — treatment types are editable here, each with its
                    own approval badge. Same editor as onboarding (#39), so a
                    therapist manages the same fields in both places. */}
                <div className="flex flex-col gap-3">
                  <h3 className="text-[16px] font-medium text-black">{t("myTreatmentAreas")}</h3>
                  {typesLoading ? (
                    <Spinner />
                  ) : (
                    <TreatmentTypesEditor
                      blocks={blocks}
                      setBlocks={setBlocks}
                      domains={domains}
                      specialties={specialties}
                      showStatus
                    />
                  )}
                  <p className="text-[13px] text-muted-foreground">
                    {t("reapprovalNotice")}
                  </p>
                </div>

                {/* #42 — package participation. The per-session figure is set
                    by admin and is read-only here. */}
                <div className="rounded-[10px] border border-border-input bg-white p-4">
                  <label className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      checked={packageEnabled}
                      onChange={(e) => setPackageEnabled(e.target.checked)}
                      className="mt-1 size-4 shrink-0 accent-primary"
                    />
                    <span className="flex flex-col gap-1">
                      <span className="text-[15px] font-medium text-black">
                        {t("joinPackageModel")}
                      </span>
                      <span className="text-[13px] font-light text-[#666]">
                        {t("packagePayoutNote", { amount: packagePayout })}
                      </span>
                    </span>
                  </label>
                  {/* Agreement §3.1 — the switch is a request; Heali approves
                      the packages track. Say where the request stands. */}
                  {packageEnabled && (
                    <p
                      className={`mt-3 rounded-[8px] px-3 py-2 text-[13px] ${
                        profile.packageTrackApproved
                          ? "bg-[#e0ffed] text-[#0d8a27]"
                          : "bg-[#FFF4D6] text-[#9A6700]"
                      }`}
                    >
                      {profile.packageTrackApproved
                        ? tPlus("tracks.profileApproved")
                        : profile.packageModelEnabled
                          ? tPlus("tracks.profileAwaiting")
                          : tPlus("tracks.profileNeedsApproval")}
                    </p>
                  )}
                </div>

                {/* Certification section */}
                <div className="mt-2">
                  <h3 className="text-[20px] font-bold text-black mb-3">{t("certification")}</h3>
                  {profile.certificates.length > 0 ? (
                    <div className="flex flex-col gap-2">
                      {profile.certificates.map((cert, i) => (
                        <div key={i} className="flex items-center justify-between rounded-[8px] border border-border-input bg-white px-3 py-2.5">
                          <div className="flex items-center gap-2">
                            <Link2 className="size-4 text-primary" />
                            <span className="text-[14px] text-primary">{cert.name}</span>
                            <span className="text-[14px] text-[#666]">{cert.size}</span>
                          </div>
                          <Trash2 className="size-4 text-muted-foreground hover:text-destructive cursor-pointer" />
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[14px] text-muted-foreground">{t("noCertificates")}</p>
                  )}
                </div>

                {/* QR Code */}
                {profile.qrCodeUrl && (
                  <div className="mt-4 text-center">
                    {/* The stored value is the bare scan token, not a URL — the
                        printable card is generated by this route. */}
                    <a
                      href="/api/practitioner-qr"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[18px] font-bold text-[#2563EB] underline"
                    >
                      {t("downloadQrPdf")}
                    </a>
                  </div>
                )}
              </div>

              {/* Save / Cancel */}
              <div className="flex gap-3 mt-8">
                <Button onClick={handleSavePrice} disabled={isSaving} className="w-[136px] bg-accent text-black">
                  {isSaving ? <Spinner size="sm" /> : t("saveChanges")}
                </Button>
                <Button variant="secondary" className="w-[136px] bg-[#f4f7f7]" onClick={() => setPrice(String(profile.price))}>
                  {t("cancelChanges")}
                </Button>
              </div>
            </div>
          </div>

          {/* Left column — bank details */}
          <div className="w-full lg:w-[417px] shrink-0">
            <div className="rounded-[12px] border border-border bg-white p-6">
              <h2 className="text-[22px] md:text-[26px] font-medium text-black mb-6">{t("bankAccountDetails")}</h2>

              <div className="flex flex-col gap-5">
                <FormField label={t("bankName")} htmlFor="bankName">
                  <Input
                    id="bankName"
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                    placeholder={t("typeHerePlaceholder")}
                  />
                </FormField>

                <FormField label={t("bankAccountNumber")} htmlFor="accountNumber">
                  <Input
                    id="accountNumber"
                    inputMode="numeric"
                    value={bankAccountNumber}
                    onChange={(e) => setBankAccountNumber(e.target.value.replace(/\D/g, ""))}
                    placeholder={t("typeHerePlaceholder")}
                  />
                </FormField>

                <div className="flex gap-3">
                  <div className="flex-1">
                    <FormField label={t("branchNumber")} htmlFor="branchNumber">
                      <Input
                        id="branchNumber"
                        inputMode="numeric"
                        value={bankBranchNumber}
                        onChange={(e) => setBankBranchNumber(e.target.value.replace(/\D/g, ""))}
                        placeholder={t("typeHerePlaceholder")}
                      />
                    </FormField>
                  </div>
                  <div className="flex-1">
                    <FormField label={t("bankNumber")} htmlFor="bankNumber">
                      <Input
                        id="bankNumber"
                        inputMode="numeric"
                        value={bankNumber}
                        onChange={(e) => setBankNumber(e.target.value.replace(/\D/g, ""))}
                        placeholder={t("typeHerePlaceholder")}
                      />
                    </FormField>
                  </div>
                </div>

                {/* #47 — tells admin what kind of receipt to expect from
                    this therapist. */}
                <FormField label={t("vatStatus")} htmlFor="vatStatus">
                  <select
                    id="vatStatus"
                    value={vatStatus}
                    onChange={(e) => setVatStatus(e.target.value)}
                    className="h-[48px] w-full rounded-[10px] border border-border-input bg-white px-3 text-[14px]"
                  >
                    <option value="">{t("selectPlaceholder")}</option>
                    <option value="exempt">{t("vatExempt")}</option>
                    <option value="registered">{t("vatRegistered")}</option>
                    <option value="company">{t("vatCompany")}</option>
                  </select>
                </FormField>

                {/* #59 / #70 — required before an invoice can be generated. */}
                <FormField label={t("businessNumber")} htmlFor="businessNumber">
                  <Input
                    id="businessNumber"
                    inputMode="numeric"
                    value={businessNumber}
                    onChange={(e) => setBusinessNumber(e.target.value.replace(/\D/g, ""))}
                    placeholder={t("typeHerePlaceholder")}
                  />
                  {!businessNumber && (
                    <p className="mt-1 rounded-[8px] bg-[#FFF4D6] px-3 py-2 text-[13px] text-[#9A6700]">
                      {t("businessNumberRequired")}
                    </p>
                  )}
                </FormField>

                <p className="text-[12px] text-muted-foreground">{t("bankDetailsNote")}</p>

                {/* #49 — a single save commits every modified section on the
                    page, not just the bank block. */}
                <div className="flex gap-3 mt-2">
                  <Button
                    onClick={handleSaveBusiness}
                    disabled={isSavingBusiness}
                    className="bg-accent text-black w-[160px]"
                  >
                    {isSavingBusiness ? <Spinner size="sm" /> : t("saveChanges")}
                  </Button>
                  <Button variant="secondary" className="bg-[#f4f7f7] w-[136px]" onClick={handleResetBank}>
                    {t("cancelChanges")}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ═══ PERSONAL TAB ═══ */}
      {activeTab === "personal" && (
        <div className="flex flex-col lg:flex-row gap-8">
          {/* Right column — personal details */}
          <div className="flex-1">
            <div className="rounded-[12px] border border-border bg-white p-6">
              <h2 className="text-[22px] font-semibold text-black mb-6">{t("personalDetails")}</h2>

              {/* Avatar with upload */}
              <div className="flex items-center gap-4 mb-6">
                <label className="relative size-[100px] rounded-full bg-muted/20 flex items-center justify-center text-[28px] font-medium text-muted-foreground overflow-hidden cursor-pointer group">
                  {avatarUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={avatarUrl} alt="" className="w-full h-full object-cover" />
                  ) : (
                    profile.name.slice(0, 2)
                  )}
                  {/* Upload overlay */}
                  <div className="absolute inset-0 bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity rounded-full">
                    {isUploadingAvatar ? (
                      <Spinner size="sm" className="border-white/30 border-t-white" />
                    ) : (
                      <Upload className="size-6 text-white" />
                    )}
                  </div>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={handleAvatarUpload}
                    disabled={isUploadingAvatar}
                  />
                </label>
                <div>
                  <p className="text-[18px] font-medium text-black">{profile.name}</p>
                  <p className="text-[14px] text-muted-foreground">{profile.email}</p>
                  <p className="text-[12px] text-primary mt-1">{t("clickPhotoToUpdate")}</p>
                </div>
              </div>

              <div className="flex flex-col gap-5">
                <FormField label={t("fullName")} htmlFor="name">
                  <div className="h-[48px] rounded-[10px] border border-border-input bg-[#f9f9f9] px-3 flex items-center text-[14px] text-black">
                    {profile.name}
                  </div>
                </FormField>

                <FormField label={t("email")} htmlFor="email">
                  <div className="h-[48px] rounded-[10px] border border-border-input bg-[#f9f9f9] px-3 flex items-center text-[14px] text-black">
                    {profile.email}
                  </div>
                </FormField>

                <FormField label={t("phone")} htmlFor="phone">
                  <div className="h-[48px] rounded-[10px] border border-border-input bg-[#f9f9f9] px-3 flex items-center text-[14px] text-black">
                    {profile.phone || "—"}
                  </div>
                </FormField>

                <FormField label={t("clinicLocation")} htmlFor="city">
                  <div className="min-h-[48px] rounded-[10px] border border-border-input bg-[#f9f9f9] px-3 py-2 flex flex-wrap gap-2 items-center text-[14px] text-black">
                    {profile.clinicCities.length > 0
                      ? profile.clinicCities.map((c) => (
                          <span key={c} className="bg-primary/10 text-primary rounded-full px-3 py-0.5 text-[13px]">{c}</span>
                        ))
                      : profile.city || "—"
                    }
                  </div>
                </FormField>

                <FormField label={t("languages")} htmlFor="languages">
                  <div className="h-[48px] rounded-[10px] border border-border-input bg-[#f9f9f9] px-3 flex items-center text-[14px] text-black">
                    {profile.languages.join(", ") || "—"}
                  </div>
                </FormField>

                <p className="text-[14px] text-muted-foreground">{t("contactSupportNote")}</p>
              </div>
            </div>
          </div>

          {/* Left column — password change */}
          <div className="w-full lg:w-[417px] shrink-0">
            <div className="rounded-[12px] border border-border bg-white p-6">
              <h2 className="text-[22px] font-medium text-black mb-6">{t("changePassword")}</h2>

              <div className="flex flex-col gap-4">
                <FormField label={t("currentPassword")} htmlFor="currentPw">
                  <Input
                    id="currentPw"
                    type="password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder={t("typeHerePlaceholder")}
                  />
                </FormField>

                <FormField label={t("newPassword")} htmlFor="newPw">
                  <Input
                    id="newPw"
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder={t("typeHerePlaceholder")}
                  />
                </FormField>

                <FormField label={t("confirmNewPassword")} htmlFor="confirmPw">
                  <Input
                    id="confirmPw"
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder={t("typeHerePlaceholder")}
                  />
                </FormField>

                <button
                  onClick={handleChangePassword}
                  disabled={isChangingPassword}
                  className="text-[16px] text-primary font-medium self-start hover:underline transition-colors mt-1"
                >
                  {isChangingPassword ? t("updating") : t("changePasswordAction")}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={showJoinPackagesDialog}
        onOpenChange={setShowJoinPackagesDialog}
        title={t("joinPackagesTitle")}
        description={t("joinPackagesDescription")}
        confirmLabel={isJoiningPackages ? t("updating") : t("joinPackagesConfirm")}
        onConfirm={handleJoinPackages}
      />
    </div>
  );
}
