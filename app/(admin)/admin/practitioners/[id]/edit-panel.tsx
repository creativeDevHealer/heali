"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { FormField } from "@/components/ui/form-field";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { createTaxonomyEntry } from "@/app/(admin)/admin/categories/actions";
import {
  fetchPractitionerBusiness,
  fetchTaxonomyOptions,
  updatePractitionerDetails,
} from "../actions";
import {
  fetchPractitionerVenue,
  updatePractitionerVenue,
  type PractitionerVenue,
} from "./venue-actions";

// `value` is persisted to the DB; only `labelKey` is user-visible.
const VAT_OPTIONS = [
  { value: "", labelKey: "vatNotSet" },
  { value: "exempt", labelKey: "vatExempt" },
  { value: "registered", labelKey: "vatRegistered" },
  { value: "company", labelKey: "vatCompany" },
] as const;

/**
 * Admin editing of a therapist's identity, taxonomy and business details —
 * therapist note T80 — followed by the spa-venue settings (Terms §11.1).
 */
export function AdminPractitionerEditPanel(props: {
  practitionerId: string;
  currentName: string;
  onSaved: () => void;
}) {
  return (
    <>
      <PractitionerDetailsPanel {...props} />
      <div className="mt-4">
        <SpaVenuePanel practitionerId={props.practitionerId} />
      </div>
    </>
  );
}

/**
 * Separate from the approve/reject block above it: those are a one-time
 * decision, this stays usable for the life of the account.
 */
function PractitionerDetailsPanel({
  practitionerId,
  currentName,
  onSaved,
}: {
  practitionerId: string;
  currentName: string;
  onSaved: () => void;
}) {
  const t = useTranslations("admin.practitioners");
  const tPanel = useTranslations("adminPanel.practitioners");
  const tc = useTranslations("common");
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Record<string, string> | null>(null);
  const [domainIds, setDomainIds] = useState<string[] | null>(null);
  const [specialtyIds, setSpecialtyIds] = useState<string[] | null>(null);
  // Admin requirements 2026-09 — add a treatment type or specialty that
  // doesn't exist yet, without leaving this screen.
  const [newDomain, setNewDomain] = useState("");
  const [newSpecialty, setNewSpecialty] = useState("");
  const [newSpecialtyDomain, setNewSpecialtyDomain] = useState("");
  const [isAdding, setIsAdding] = useState(false);

  const { data: business, isLoading } = useQuery({
    queryKey: ["admin-practitioner-business", practitionerId],
    queryFn: () => fetchPractitionerBusiness(practitionerId),
  });
  const { data: taxonomy } = useQuery({
    queryKey: ["admin-taxonomy-options"],
    queryFn: fetchTaxonomyOptions,
  });

  const { mutate: save, isPending } = useMutation({
    mutationFn: () =>
      updatePractitionerDetails(practitionerId, {
        full_name: draft!.fullName,
        display_name: draft!.displayName,
        domain_ids: domainIds ?? business!.domainIds,
        specialty_ids: specialtyIds ?? business!.specialtyIds,
        business_number: draft!.businessNumber,
        vat_status: draft!.vatStatus,
        bank_name: draft!.bankName,
        bank_number: draft!.bankNumber,
        bank_branch_number: draft!.bankBranchNumber,
        bank_account_number: draft!.bankAccountNumber,
      }),
    onSuccess: (result) => {
      if (result.success) {
        toast.success(t("detailsUpdated"));
        setDraft(null);
        setDomainIds(null);
        setSpecialtyIds(null);
        queryClient.invalidateQueries({
          queryKey: ["admin-practitioner-business", practitionerId],
        });
        onSaved();
      } else toast.error(result.error ?? tc("error"));
    },
  });

  // Only the specialties belonging to the selected treatment types are offered;
  // a specialty without its parent type would never surface in discovery.
  const selectedDomains = domainIds ?? business?.domainIds ?? [];
  const specialtyOptions = useMemo(() => {
    const all = taxonomy?.specialties ?? [];
    if (selectedDomains.length === 0) return all;
    return all.filter((s) => selectedDomains.includes(s.domainId));
  }, [taxonomy, selectedDomains]);
  // A new specialty hangs under one of the chosen types, or any type when none is chosen.
  const parentOptions = useMemo(() => {
    const all = taxonomy?.domains ?? [];
    return selectedDomains.length === 0 ? all : all.filter((d) => selectedDomains.includes(d.id));
  }, [taxonomy, selectedDomains]);

  if (isLoading || !business) {
    return (
      <div className="flex justify-center py-10">
        <Spinner />
      </div>
    );
  }

  // Seeded on first edit, so a background refetch can't clobber typing.
  const startEditing = () =>
    setDraft({
      fullName: currentName,
      displayName: business.displayName,
      businessNumber: business.businessNumber,
      vatStatus: business.vatStatus,
      bankName: business.bankName,
      bankNumber: business.bankNumber,
      bankBranchNumber: business.bankBranchNumber,
      bankAccountNumber: business.bankAccountNumber,
    });

  /** Create the entry (active immediately — admin is the approver) and select it. */
  const addEntry = async (kind: "domain" | "specialty") => {
    const name = (kind === "domain" ? newDomain : newSpecialty).trim();
    const domainId = newSpecialtyDomain || parentOptions[0]?.id;
    if (!name || (kind === "specialty" && !domainId)) return;
    setIsAdding(true);
    const result = await createTaxonomyEntry(
      kind === "domain" ? { kind: "domain", name } : { kind: "specialty", name, domainId }
    );
    setIsAdding(false);
    if (!result.success || !result.id) {
      toast.error(result.error ?? tc("error"));
      return;
    }
    await queryClient.invalidateQueries({ queryKey: ["admin-taxonomy-options"] });
    const newId = result.id;
    if (kind === "domain") {
      setDomainIds((prev) => [...(prev ?? business.domainIds), newId]);
      setNewDomain("");
    } else {
      // Its parent has to be selected too, or the specialty would be filtered out.
      if (domainId && !selectedDomains.includes(domainId)) {
        setDomainIds((prev) => [...(prev ?? business.domainIds), domainId]);
      }
      setSpecialtyIds((prev) => [...(prev ?? business.specialtyIds), newId]);
      setNewSpecialty("");
    }
    toast.success(tPanel("added"));
  };

  if (!draft) {
    return (
      <div className="rounded-[12px] border border-border bg-white p-5">
        <h2 className="mb-3 text-[18px] font-medium text-black">{t("identityBusinessTitle")}</h2>
        <dl className="grid gap-3 sm:grid-cols-2">
          <Field label={t("labelFullName")} value={currentName} />
          <Field label={t("labelDisplayName")} value={business.displayName || "—"} />
          <Field label={t("labelBusinessNumber")} value={business.businessNumber || "—"} />
          <Field
            label={t("labelVatStatus")}
            value={(() => {
              const match = VAT_OPTIONS.find((v) => v.value === business.vatStatus);
              return match ? t(match.labelKey) : "—";
            })()}
          />
          <Field label={t("labelBank")} value={business.bankName || "—"} />
          <Field label={t("labelAccount")} value={business.bankAccountNumber || "—"} />
        </dl>
        <Button variant="secondary" className="mt-4 bg-[#f4f7f7]" onClick={startEditing}>
          {t("editDetails")}
        </Button>
      </div>
    );
  }

  return (
    <div className="rounded-[12px] border border-border bg-white p-5">
      <h2 className="mb-4 text-[18px] font-medium text-black">{t("editDetails")}</h2>

      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label={t("labelFullName")} htmlFor="fullName">
          <Input
            id="fullName"
            value={draft.fullName}
            onChange={(e) => setDraft({ ...draft, fullName: e.target.value })}
          />
        </FormField>
        <FormField label={t("labelDisplayName")} htmlFor="displayName">
          <Input
            id="displayName"
            value={draft.displayName}
            onChange={(e) => setDraft({ ...draft, displayName: e.target.value })}
          />
        </FormField>
        <FormField label={t("labelBusinessNumber")} htmlFor="businessNumber">
          <Input
            id="businessNumber"
            inputMode="numeric"
            value={draft.businessNumber}
            onChange={(e) => setDraft({ ...draft, businessNumber: e.target.value })}
          />
        </FormField>
        <FormField label={t("labelVatStatus")} htmlFor="vatStatus">
          <select
            id="vatStatus"
            value={draft.vatStatus}
            onChange={(e) => setDraft({ ...draft, vatStatus: e.target.value })}
            className="h-12 w-full rounded-[10px] border border-border-input bg-white px-3 text-[15px]"
          >
            {VAT_OPTIONS.map((v) => (
              <option key={v.value} value={v.value}>
                {t(v.labelKey)}
              </option>
            ))}
          </select>
        </FormField>
        <FormField label={t("labelBankName")} htmlFor="bankName">
          <Input
            id="bankName"
            value={draft.bankName}
            onChange={(e) => setDraft({ ...draft, bankName: e.target.value })}
          />
        </FormField>
        <FormField label={t("labelBankNumber")} htmlFor="bankNumber">
          <Input
            id="bankNumber"
            inputMode="numeric"
            value={draft.bankNumber}
            onChange={(e) => setDraft({ ...draft, bankNumber: e.target.value })}
          />
        </FormField>
        <FormField label={t("labelBankBranch")} htmlFor="bankBranchNumber">
          <Input
            id="bankBranchNumber"
            inputMode="numeric"
            value={draft.bankBranchNumber}
            onChange={(e) => setDraft({ ...draft, bankBranchNumber: e.target.value })}
          />
        </FormField>
        <FormField label={t("labelBankAccountNumber")} htmlFor="bankAccountNumber">
          <Input
            id="bankAccountNumber"
            inputMode="numeric"
            value={draft.bankAccountNumber}
            onChange={(e) => setDraft({ ...draft, bankAccountNumber: e.target.value })}
          />
        </FormField>
      </div>

      <Picker
        label={t("labelDomains")}
        options={taxonomy?.domains ?? []}
        selected={selectedDomains}
        onToggle={(id) =>
          setDomainIds((prev) => {
            const current = prev ?? business.domainIds;
            return current.includes(id)
              ? current.filter((x) => x !== id)
              : [...current, id];
          })
        }
      />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Input
          value={newDomain}
          onChange={(e) => setNewDomain(e.target.value)}
          placeholder={tPanel("newDomainPlaceholder")}
          className="h-10 max-w-[260px]"
        />
        <Button
          type="button"
          variant="secondary"
          className="h-10 bg-[#f4f7f7]"
          disabled={!newDomain.trim() || isAdding}
          onClick={() => addEntry("domain")}
        >
          {tPanel("add")}
        </Button>
      </div>

      <Picker
        label={t("labelSpecialties")}
        options={specialtyOptions}
        selected={specialtyIds ?? business.specialtyIds}
        onToggle={(id) =>
          setSpecialtyIds((prev) => {
            const current = prev ?? business.specialtyIds;
            return current.includes(id)
              ? current.filter((x) => x !== id)
              : [...current, id];
          })
        }
      />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Input
          value={newSpecialty}
          onChange={(e) => setNewSpecialty(e.target.value)}
          placeholder={tPanel("newSpecialtyPlaceholder")}
          className="h-10 max-w-[240px]"
        />
        <select
          value={newSpecialtyDomain || parentOptions[0]?.id || ""}
          onChange={(e) => setNewSpecialtyDomain(e.target.value)}
          aria-label={tPanel("parentDomain")}
          className="h-10 rounded-[10px] border border-border-input bg-white px-3 text-[14px]"
        >
          {parentOptions.map((d) => (
            <option key={d.id} value={d.id}>{d.name}</option>
          ))}
        </select>
        <Button
          type="button"
          variant="secondary"
          className="h-10 bg-[#f4f7f7]"
          disabled={!newSpecialty.trim() || isAdding || parentOptions.length === 0}
          onClick={() => addEntry("specialty")}
        >
          {tPanel("add")}
        </Button>
      </div>

      <div className="mt-5 flex gap-3">
        <Button disabled={isPending} onClick={() => save()} className="bg-accent text-black">
          {isPending ? <Spinner size="sm" /> : t("saveChanges")}
        </Button>
        <Button
          variant="secondary"
          className="bg-[#f4f7f7]"
          onClick={() => {
            setDraft(null);
            setDomainIds(null);
            setSpecialtyIds(null);
          }}
        >
          {tc("cancel")}
        </Button>
      </div>
    </div>
  );
}

/**
 * Terms of Use §11.1 — a spa venue and its own terms, which the patient sees
 * on the profile and must accept when booking there.
 *
 * Saved optimistically: the cached venue is updated as the admin saves and
 * rolled back if the server refuses.
 */
function SpaVenuePanel({ practitionerId }: { practitionerId: string }) {
  const t = useTranslations("bookingOptions");
  const tc = useTranslations("common");
  const queryClient = useQueryClient();
  const queryKey = ["admin-practitioner-venue", practitionerId];
  // Seeded when editing starts, so a background refetch can't clobber typing.
  const [draft, setDraft] = useState<PractitionerVenue | null>(null);

  const { data: venue, isLoading } = useQuery({
    queryKey,
    queryFn: () => fetchPractitionerVenue(practitionerId),
  });

  const { mutate: save, isPending } = useMutation({
    mutationFn: async (next: PractitionerVenue) => {
      const result = await updatePractitionerVenue(practitionerId, next);
      if (!result.success) throw new Error(result.error ?? tc("error"));
      return result;
    },
    onMutate: async (next) => {
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<PractitionerVenue>(queryKey);
      queryClient.setQueryData<PractitionerVenue>(queryKey, {
        isSpa: next.isSpa,
        spaTerms: next.spaTerms.trim(),
        spaTermsEn: next.spaTermsEn.trim(),
      });
      setDraft(null);
      return { previous, next };
    },
    onError: (err, _next, context) => {
      if (context?.previous) queryClient.setQueryData(queryKey, context.previous);
      // Back into the editor with what they typed, so nothing is lost.
      if (context?.next) setDraft(context.next);
      toast.error(err instanceof Error ? err.message : tc("error"));
    },
    onSuccess: () => toast.success(t("adminSpaSaved")),
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });

  if (isLoading || !venue) {
    return (
      <div className="flex justify-center rounded-[12px] border border-border bg-white py-6">
        <Spinner />
      </div>
    );
  }

  if (!draft) {
    return (
      <div className="rounded-[12px] border border-border bg-white p-5">
        <h2 className="mb-1 text-[18px] font-medium text-black">{t("adminSpaTitle")}</h2>
        <p className="mb-3 text-[13px] text-muted-foreground">{t("adminSpaHint")}</p>
        <p className="text-[15px] text-black">
          {venue.isSpa ? t("adminSpaOn") : t("adminSpaOff")}
        </p>
        {venue.isSpa && venue.spaTerms && (
          <p className="mt-2 line-clamp-4 whitespace-pre-line text-[14px] text-muted-foreground">
            {venue.spaTerms}
          </p>
        )}
        <Button
          variant="secondary"
          className="mt-4 bg-[#f4f7f7]"
          onClick={() => setDraft(venue)}
        >
          {t("adminSpaEdit")}
        </Button>
      </div>
    );
  }

  return (
    <div className="rounded-[12px] border border-border bg-white p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[18px] font-medium text-black">{t("adminSpaTitle")}</h2>
          <p className="text-[13px] text-muted-foreground">{t("adminSpaHint")}</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={draft.isSpa}
          aria-label={t("adminSpaTitle")}
          onClick={() => setDraft({ ...draft, isSpa: !draft.isSpa })}
          className={cn(
            "relative h-[28px] w-[52px] shrink-0 rounded-full transition-colors",
            draft.isSpa ? "bg-primary" : "bg-border-input"
          )}
        >
          <span
            className={cn(
              "absolute top-[3px] size-[22px] rounded-full bg-white transition-all",
              draft.isSpa ? "start-[27px]" : "start-[3px]"
            )}
          />
        </button>
      </div>

      <div className="flex flex-col gap-4">
        <FormField
          label={t("adminSpaTermsLabel")}
          htmlFor="spaTerms"
          required={draft.isSpa}
        >
          <Textarea
            id="spaTerms"
            value={draft.spaTerms}
            onChange={(e) => setDraft({ ...draft, spaTerms: e.target.value })}
          />
        </FormField>
        <FormField label={t("adminSpaTermsEnLabel")} htmlFor="spaTermsEn">
          <Textarea
            id="spaTermsEn"
            dir="ltr"
            value={draft.spaTermsEn}
            onChange={(e) => setDraft({ ...draft, spaTermsEn: e.target.value })}
          />
        </FormField>
      </div>

      <div className="mt-5 flex gap-3">
        <Button
          disabled={isPending}
          onClick={() => {
            // Same rule as the server — checked first so the optimistic update
            // never shows a spa without terms.
            if (draft.isSpa && !draft.spaTerms.trim()) {
              toast.error(t("adminSpaTermsRequired"));
              return;
            }
            save(draft);
          }}
          className="bg-accent text-black"
        >
          {isPending ? <Spinner size="sm" /> : tc("save")}
        </Button>
        <Button variant="secondary" className="bg-[#f4f7f7]" onClick={() => setDraft(null)}>
          {tc("cancel")}
        </Button>
      </div>
    </div>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[13px] text-muted-foreground">{label}</dt>
      <dd className="text-[15px] text-black">{value}</dd>
    </div>
  );
}

function Picker({
  label,
  options,
  selected,
  onToggle,
}: {
  label: string;
  options: { id: string; name: string }[];
  selected: string[];
  onToggle: (id: string) => void;
}) {
  const t = useTranslations("admin.practitioners");

  return (
    <div className="mt-4">
      <span className="mb-2 block text-[14px] text-black">{label}</span>
      <div className="flex flex-wrap gap-2">
        {options.length === 0 ? (
          <p className="text-[14px] text-muted-foreground">{t("noOptions")}</p>
        ) : (
          options.map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => onToggle(option.id)}
              aria-pressed={selected.includes(option.id)}
              className={cn(
                "rounded-full border px-3.5 py-1.5 text-[14px] transition-colors",
                selected.includes(option.id)
                  ? "border-primary bg-primary/5 font-medium text-primary"
                  : "border-border-input bg-white text-foreground hover:border-primary/40"
              )}
            >
              {option.name}
            </button>
          ))
        )}
      </div>
    </div>
  );
}
