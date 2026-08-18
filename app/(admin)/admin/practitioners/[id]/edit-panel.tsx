"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import {
  fetchPractitionerBusiness,
  fetchTaxonomyOptions,
  updatePractitionerDetails,
} from "../actions";

// `value` is persisted to the DB; only `labelKey` is user-visible.
const VAT_OPTIONS = [
  { value: "", labelKey: "vatNotSet" },
  { value: "exempt", labelKey: "vatExempt" },
  { value: "registered", labelKey: "vatRegistered" },
  { value: "company", labelKey: "vatCompany" },
] as const;

/**
 * Admin editing of a therapist's identity, taxonomy and business details —
 * therapist note T80.
 *
 * Separate from the approve/reject block above it: those are a one-time
 * decision, this stays usable for the life of the account.
 */
export function AdminPractitionerEditPanel({
  practitionerId,
  currentName,
  onSaved,
}: {
  practitionerId: string;
  currentName: string;
  onSaved: () => void;
}) {
  const t = useTranslations("admin.practitioners");
  const tc = useTranslations("common");
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Record<string, string> | null>(null);
  const [domainIds, setDomainIds] = useState<string[] | null>(null);
  const [specialtyIds, setSpecialtyIds] = useState<string[] | null>(null);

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
