"use client";

/* eslint-disable react-hooks/set-state-in-effect */

import { useEffect, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { ArrowLeft, Link2, Trash2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { FormField } from "@/components/ui/form-field";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { toast } from "sonner";
import {
  TreatmentTypesEditor,
  useTreatmentTypeData,
  toPayload,
  emptyBlock,
  type BlockDraft,
} from "@/components/practitioner/treatment-types-editor";
import {
  PackageTrackPicker,
  PACKAGE_TRACK_OPTIONS_KEY,
} from "@/components/practitioner/package-track-picker";
import {
  saveTreatmentTypes,
  savePackageModel,
  fetchPackageSessionPayout,
  fetchMyTreatmentTypes,
} from "@/app/(practitioner)/practitioner-onboarding/actions";
import { ProfilePhotoField } from "@/app/(practitioner)/practitioner-onboarding/_steps/profile-photo-field";
import {
  fetchProfileData,
  updatePassword,
  joinHealiPackages,
  updateBankDetails,
  type PractitionerProfileData,
} from "./actions";
import { removeTreatmentTypeCertificate } from "./change-actions";
import { RequestChangeDialog } from "./request-change-dialog";
import { ProfileDetailsSection } from "./profile-details-section";
import { PAGE_BODY_Y, PAGE_CONTAINER } from "@/components/shared/page-container";

const PROFILE_QUERY_KEY = ["practitioner-profile"];

/**
 * Client notes 2026-10-25 — "I didn't see where … bank account details are
 * updated / where the practitioner sets עוסק פטור or מורשה / uploads a
 * receipt". Everything was there, two tabs and a long editor deep. This index
 * names each part and jumps to it (switching tab when needed); the receipts
 * live on My Income, so that entry is a link.
 */
type ProfileTab = "business" | "personal";
const SECTION_INDEX: { key: string; tab: ProfileTab; anchor: string }[] = [
  { key: "details", tab: "personal", anchor: "personal-details" },
  { key: "treatments", tab: "business", anchor: "treatment-types" },
  { key: "payment", tab: "business", anchor: "payment-details" },
  { key: "password", tab: "personal", anchor: "change-password" },
];

/** The last path segment of a storage URL, for certificates saved without a name. */
function fileNameFromUrl(url: string): string {
  const last = url.split("?")[0].split("/").pop() ?? "";
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

export default function PractitionerProfilePage() {
  const t = useTranslations("practitioner.profile");
  const tPractitioner = useTranslations("practitioner");
  const tProfile = useTranslations("practitionerPlus.profile");
  const tErrors = useTranslations("errors");
  const tPlus = useTranslations("adminPlus");
  const tEdit = useTranslations("profileEdit");
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<ProfileTab>("business");
  // #43-46 — shared block editor state.
  const {
    blocks,
    setBlocks,
    domains,
    specialties,
    isLoading: typesLoading,
  } = useTreatmentTypeData();
  const [packageEnabled, setPackageEnabled] = useState(false);
  // Client notes 2026-10-25 — which packages the request is for. Bumping the
  // key remounts the picker, which re-reads the saved request (cancel).
  const [packageIds, setPackageIds] = useState<string[] | undefined>(undefined);
  const [packagePickerKey, setPackagePickerKey] = useState(0);
  const [packagePayout, setPackagePayout] = useState(150);
  const [vatStatus, setVatStatus] = useState("");
  const [businessNumber, setBusinessNumber] = useState("");
  const [isSavingBusiness, setIsSavingBusiness] = useState(false);
  const [showJoinPackagesDialog, setShowJoinPackagesDialog] = useState(false);
  const [isJoiningPackages, setIsJoiningPackages] = useState(false);
  const [certificateToRemove, setCertificateToRemove] = useState<{
    blockId: string;
    typeName: string;
  } | null>(null);
  const [showChangeRequest, setShowChangeRequest] = useState(false);

  // Avatar
  const [avatarUrl, setAvatarUrl] = useState("");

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
    queryKey: PROFILE_QUERY_KEY,
    queryFn: fetchProfileData,
  });

  // Seed editable form state from the loaded profile (re-seeds after refetch,
  // e.g. once the practitioner joins Heali packages).
  useEffect(() => {
    if (profile) {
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

  /** Show the section's tab, then bring the section into view once it renders. */
  const jumpTo = (tab: ProfileTab, anchor: string) => {
    setActiveTab(tab);
    requestAnimationFrame(() =>
      document.getElementById(anchor)?.scrollIntoView({ behavior: "smooth", block: "start" })
    );
  };

  // Deep links from My Income (/profile#payment-details) and elsewhere: the
  // browser's own hash jump fires before the profile has loaded, so redo it.
  const hasProfile = Boolean(profile);
  useEffect(() => {
    if (!hasProfile) return;
    const anchor = window.location.hash.slice(1);
    const target = SECTION_INDEX.find((s) => s.anchor === anchor);
    if (target) jumpTo(target.tab, target.anchor);
    // Once per load — not on every refetch.
  }, [hasProfile]);

  /** Reload the blocks as saved — after a save (statuses move) or a cancel. */
  const reloadBlocks = async () => {
    const saved = await fetchMyTreatmentTypes();
    setBlocks(
      saved.length > 0
        ? saved.map((b) => ({ ...b, key: b.id, typeQuery: "", specialtyQuery: "" }))
        : [emptyBlock()]
    );
  };

  const patchProfileCache = (patch: Partial<PractitionerProfileData>) =>
    queryClient.setQueryData<PractitionerProfileData | null>(PROFILE_QUERY_KEY, (old) =>
      old ? { ...old, ...patch } : old
    );

  /**
   * #49 — one save commits everything on the page: treatment-type edits, bank
   * details, VAT status and the package toggle. Anything needing approval is
   * submitted as part of it. Both "save" buttons on the business tab run it.
   * (The one under the treatment types used to save a profile-level price that
   * had no input on the page, so edits made right above it were never saved.)
   */
  const handleSaveBusiness = async () => {
    setIsSavingBusiness(true);
    const packageResult = await savePackageModel(packageEnabled, packageIds);
    if (!packageResult.success && packageIds !== undefined) {
      // A packages-track request has to name a package (client notes 2026-10-25).
      setIsSavingBusiness(false);
      toast.error(packageResult.error ?? t("saveError"));
      return;
    }
    if (packageResult.success) {
      void queryClient.invalidateQueries({ queryKey: PACKAGE_TRACK_OPTIONS_KEY });
    }
    const blocksResult = await saveTreatmentTypes(toPayload(blocks));
    if (!blocksResult.success) {
      setIsSavingBusiness(false);
      toast.error(blocksResult.error ?? t("saveError"));
      return;
    }
    // Edited blocks are pending again (#44) — show it.
    await reloadBlocks();
    const bankResult = await updateBankDetails({
      bankName,
      bankAccountNumber,
      bankBranchNumber,
      bankNumber,
      vatStatus,
      businessNumber,
    });
    setIsSavingBusiness(false);
    if (bankResult.success) {
      // What's saved is now what "cancel" goes back to.
      patchProfileCache({
        bankName,
        bankAccountNumber,
        bankBranchNumber,
        bankNumber,
        vatStatus,
        businessNumber,
        ...(packageResult.success ? { packageModelEnabled: packageEnabled } : {}),
      });
      toast.success(t("savedPendingApproval"));
    } else {
      toast.error(bankResult.error ?? t("saveError"));
    }
  };

  const handleResetTreatments = () => {
    if (profile) setPackageEnabled(profile.packageModelEnabled);
    setPackagePickerKey((k) => k + 1);
    void reloadBlocks();
  };

  const handleResetBank = () => {
    if (!profile) return;
    setBankName(profile.bankName);
    setBankAccountNumber(profile.bankAccountNumber);
    setBankBranchNumber(profile.bankBranchNumber);
    setBankNumber(profile.bankNumber);
  };

  /**
   * The certificate trash icon — it had no handler. Removing a certificate
   * sends its treatment type back to review, so it asks first, and the list
   * updates at once (rolled back if the server refuses).
   */
  const removeCertificate = useMutation({
    mutationFn: (blockId: string) => removeTreatmentTypeCertificate(blockId),
    onMutate: (blockId) => {
      const before = blocks.find((b) => b.id === blockId);
      setBlocks((prev) =>
        prev.map((b) => (b.id === blockId ? { ...b, certificateUrl: null, status: "pending" } : b))
      );
      setCertificateToRemove(null);
      return { blockId, before };
    },
    onError: (err, _blockId, context) => {
      console.error("[removeTreatmentTypeCertificate]", err);
      restoreCertificate(context);
      toast.error(t("saveError"));
    },
    onSuccess: (result, _blockId, context) => {
      if (!result.success) {
        restoreCertificate(context);
        toast.error(result.error ?? t("saveError"));
        return;
      }
      toast.success(tProfile("certificateRemoved"));
    },
  });

  /** Put back only what the removal changed, keeping any other edits since. */
  function restoreCertificate(context?: { blockId: string; before?: BlockDraft }) {
    if (!context?.before) return;
    const { certificateUrl, status } = context.before;
    setBlocks((prev) =>
      prev.map((b) => (b.id === context.blockId ? { ...b, certificateUrl, status } : b))
    );
  }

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

  // Treatment types, price and certificates go back to approval when changed
  // (#44); contact details, locations, languages and the "about" text are
  // edited directly and go live, with admin notified (client notes 2026-10-25,
  // see ./details-actions.ts).
  const isApproved = profile.verificationStatus === "approved";
  // #53 — approved, but not on the site because there is no photo yet.
  const waitingForPhoto = isApproved && !profile.isPubliclyVisible && !avatarUrl;

  // Each treatment type carries its own certificate (#19); list them from the
  // blocks, which is what admin approves, rather than the storage folder.
  const certificateRows = blocks
    .filter((b): b is BlockDraft & { id: string; certificateUrl: string } =>
      Boolean(b.id && b.certificateUrl)
    )
    .map((b) => ({
      blockId: b.id,
      url: b.certificateUrl,
      typeName:
        domains.find((d) => d.id === b.domainId)?.name ?? b.customDomainName ?? "",
      fileName: profile.certificateNames[b.certificateUrl] || fileNameFromUrl(b.certificateUrl),
    }));

  return (
    <div className={`${PAGE_CONTAINER} ${PAGE_BODY_Y}`}>
      <div className="w-full max-w-[1100px] me-auto">
      <h1 className="text-[28px] md:text-[36px] font-bold text-black mb-4">{tPractitioner("myProfile")}</h1>

      {/* Section index — client notes 2026-10-25. Wraps on phones; nothing
          scrolls sideways. */}
      <nav aria-label={tEdit("sectionIndexLabel")} className="mb-5">
        <ul className="flex flex-wrap gap-2">
          {SECTION_INDEX.map((s) => (
            <li key={s.key}>
              <button
                type="button"
                onClick={() => jumpTo(s.tab, s.anchor)}
                className="rounded-full border border-border-input bg-white px-3 py-1.5 text-[14px] text-foreground transition-colors hover:border-primary/40 hover:text-primary"
              >
                {tEdit(`index.${s.key}`)}
              </button>
            </li>
          ))}
          <li>
            <Link
              href="/income#receipts"
              className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/5 px-3 py-1.5 text-[14px] font-medium text-primary transition-colors hover:bg-primary/10"
            >
              {tEdit("index.receipts")}
              {/* Points "onward" — left, in RTL. */}
              <ArrowLeft className="size-3.5 ltr:rotate-180" aria-hidden />
            </Link>
          </li>
        </ul>
      </nav>

      {/* Tab switcher */}
      <div className="flex rounded-[10px] bg-white p-[6px] mb-8 w-full max-w-[567px]">
        <button
          type="button"
          onClick={() => setActiveTab("business")}
          aria-pressed={activeTab === "business"}
          className={`flex-1 py-2.5 rounded-[8px] text-[18px] transition-colors ${
            activeTab === "business" ? "bg-accent font-normal text-black" : "font-light text-black"
          }`}
        >
          {t("businessDetails")}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("personal")}
          aria-pressed={activeTab === "personal"}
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
          <div className="min-w-0 flex-1 lg:max-w-[499px]">
            <div className="rounded-[12px] border border-border bg-white p-4 sm:p-6">
              <h2 className="text-[22px] font-semibold text-black mb-6">{t("businessDetails")}</h2>

              <div className="flex flex-col gap-5">
                {/* #43-46 — treatment types are editable here, each with its
                    own approval badge. Same editor as onboarding (#39), so a
                    therapist manages the same fields in both places. */}
                <div id="treatment-types" className="flex scroll-mt-24 flex-col gap-3">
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
                  {/* Client notes 2026-10-25 — the request names its packages. */}
                  {packageEnabled && (
                    <PackageTrackPicker
                      key={packagePickerKey}
                      blocks={blocks}
                      selected={packageIds}
                      onChange={setPackageIds}
                    />
                  )}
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

                {/* Certification section — one row per treatment type that
                    carries a certificate. */}
                <div className="mt-2">
                  <h3 className="text-[20px] font-bold text-black mb-3">{t("certification")}</h3>
                  {certificateRows.length > 0 ? (
                    <ul className="flex flex-col gap-2">
                      {certificateRows.map((cert) => (
                        <li key={cert.blockId} className="flex items-center justify-between gap-3 rounded-[8px] border border-border-input bg-white px-3 py-2.5">
                          <a
                            href={cert.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex min-w-0 items-center gap-2"
                          >
                            <Link2 className="size-4 shrink-0 text-primary" aria-hidden />
                            <span className="flex min-w-0 flex-col">
                              <span className="truncate text-[14px] text-primary">{cert.fileName}</span>
                              {cert.typeName && (
                                <span className="truncate text-[12px] text-[#666]">{cert.typeName}</span>
                              )}
                            </span>
                          </a>
                          <button
                            type="button"
                            onClick={() =>
                              setCertificateToRemove({ blockId: cert.blockId, typeName: cert.typeName })
                            }
                            disabled={removeCertificate.isPending}
                            aria-label={tProfile("removeCertificateAria", { name: cert.fileName })}
                            className="shrink-0 rounded-full p-1 text-muted-foreground hover:text-destructive disabled:opacity-50"
                          >
                            <Trash2 className="size-4" aria-hidden />
                          </button>
                        </li>
                      ))}
                    </ul>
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

              {/* Save / Cancel — share the row on phones (two fixed 136px
                  buttons overflowed a 320px card). */}
              <div className="flex gap-3 mt-8">
                <Button onClick={handleSaveBusiness} disabled={isSavingBusiness} className="flex-1 sm:flex-none sm:w-[136px] bg-accent text-black">
                  {isSavingBusiness ? <Spinner size="sm" /> : t("saveChanges")}
                </Button>
                <Button
                  variant="secondary"
                  className="flex-1 sm:flex-none sm:w-[136px] bg-[#f4f7f7]"
                  onClick={handleResetTreatments}
                  disabled={isSavingBusiness}
                >
                  {t("cancelChanges")}
                </Button>
              </div>
            </div>
          </div>

          {/* Left column — payment details: bank account, VAT status and
              business number, under one name the client can find (client
              notes 2026-10-25), with the way to the monthly receipts. */}
          <div className="w-full min-w-0 lg:w-[417px] shrink-0">
            <div
              id="payment-details"
              className="scroll-mt-24 rounded-[12px] border border-border bg-white p-4 sm:p-6"
            >
              <h2 className="text-[22px] md:text-[26px] font-medium text-black">{tEdit("paymentTitle")}</h2>
              <p className="mt-1 mb-3 text-[13px] text-muted-foreground">{tEdit("paymentSubtitle")}</p>
              <Link
                href="/income#receipts"
                className="mb-6 inline-flex items-center gap-1 text-[14px] font-medium text-primary hover:underline"
              >
                {tEdit("receiptsLink")}
                <ArrowLeft className="size-3.5 ltr:rotate-180" aria-hidden />
              </Link>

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
                    className="bg-accent text-black flex-1 sm:flex-none sm:w-[160px]"
                  >
                    {isSavingBusiness ? <Spinner size="sm" /> : t("saveChanges")}
                  </Button>
                  <Button variant="secondary" className="bg-[#f4f7f7] flex-1 sm:flex-none sm:w-[136px]" onClick={handleResetBank}>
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
          <div className="min-w-0 flex-1">
            <div
              id="personal-details"
              className="scroll-mt-24 rounded-[12px] border border-border bg-white p-4 sm:p-6"
            >
              <h2 className="text-[22px] font-semibold text-black mb-6">{t("personalDetails")}</h2>

              {/* #53 / PRD §8.4 — the photo is required, and an approved
                  therapist without one isn't on the site. Uploading one here
                  publishes them straight away. */}
              {waitingForPhoto && (
                <p role="status" className="mb-4 rounded-[10px] bg-[#FFF4D6] px-4 py-3 text-[14px] text-[#9A6700]">
                  {tProfile("notPublishedMissingPhoto")}
                </p>
              )}

              <div className="mb-6 flex flex-col gap-1">
                <ProfilePhotoField
                  value={avatarUrl || null}
                  fallback={profile.name.slice(0, 2)}
                  onUploaded={(url) => {
                    setAvatarUrl(url);
                    patchProfileCache({ profilePhotoUrl: url });
                    toast.success(t("avatarUpdated"));
                    // An approved therapist waiting only for a photo is
                    // published by the upload; read the new state back.
                    if (isApproved && !profile.isPubliclyVisible) {
                      void queryClient.invalidateQueries({ queryKey: PROFILE_QUERY_KEY });
                    }
                  }}
                />
                <p className="text-[18px] font-medium text-black">{profile.name}</p>
                <p className="text-[14px] text-muted-foreground">{profile.email}</p>
              </div>

              {/* Client notes 2026-10-25 — every part editable in place, each
                  with its own "עריכה"; replaces the read-only list and the
                  "request a change" dead end. */}
              <ProfileDetailsSection
                name={profile.name}
                email={profile.email}
                onRequestChange={() => setShowChangeRequest(true)}
              />
            </div>
          </div>

          {/* Left column — password change */}
          <div className="w-full min-w-0 lg:w-[417px] shrink-0">
            <div
              id="change-password"
              className="scroll-mt-24 rounded-[12px] border border-border bg-white p-4 sm:p-6"
            >
              <h2 className="text-[22px] font-medium text-black mb-6">{t("changePassword")}</h2>

              <div className="flex flex-col gap-4">
                <FormField label={t("currentPassword")} htmlFor="currentPw">
                  <PasswordInput
                    id="currentPw"
                    autoComplete="current-password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder={t("typeHerePlaceholder")}
                  />
                </FormField>

                <FormField label={t("newPassword")} htmlFor="newPw">
                  <PasswordInput
                    id="newPw"
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder={t("typeHerePlaceholder")}
                  />
                </FormField>

                <FormField label={t("confirmNewPassword")} htmlFor="confirmPw">
                  <PasswordInput
                    id="confirmPw"
                    autoComplete="new-password"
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

      <ConfirmDialog
        open={certificateToRemove !== null}
        onOpenChange={(open) => {
          if (!open) setCertificateToRemove(null);
        }}
        title={tProfile("removeCertificateTitle")}
        description={
          certificateToRemove?.typeName
            ? tProfile("removeCertificateBody", { type: certificateToRemove.typeName })
            : tProfile("removeCertificateBodyNoType")
        }
        confirmLabel={tProfile("removeCertificateConfirm")}
        destructive
        onConfirm={() => {
          if (certificateToRemove) removeCertificate.mutate(certificateToRemove.blockId);
        }}
      />

      <RequestChangeDialog open={showChangeRequest} onOpenChange={setShowChangeRequest} />
      </div>
    </div>
  );
}
