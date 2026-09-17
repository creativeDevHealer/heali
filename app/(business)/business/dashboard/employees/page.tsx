"use client";

import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { CalendarClock, Download, Heart, Pencil, Plus, Send, Trash2, Upload, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { downloadBase64, XLSX_MIME } from "@/lib/download";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { Spinner } from "@/components/ui/spinner";
import { EmptyState } from "@/components/shared/empty-state";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { toast } from "sonner";
import {
  buildEmployeeExportCsv,
  downloadCsv,
} from "@/lib/csv/employees";
import {
  fetchEmployees,
  upsertEmployee,
  deleteEmployee,
  importEmployeesFile,
  downloadEmployeeTemplate,
  type EmployeeRow,
} from "./actions";

const blankDraft = {
  fullName: "",
  email: "",
  department: "",
  dateOfBirth: "",
  startDate: "",
};

/**
 * Employee management — B2B notes #25–#28.
 *
 * Two ways in, both deduplicating by email: the bulk CSV card here for the
 * full roster, and targeted additions from the gift wizard (#27).
 */
export default function EmployeesPage() {
  const t = useTranslations("business.employees");
  const tCommon = useTranslations("common");
  const queryClient = useQueryClient();
  const fileInput = useRef<HTMLInputElement>(null);
  const router = useRouter();

  const [editing, setEditing] = useState<EmployeeRow | null>(null);
  const [draft, setDraft] = useState(blankDraft);
  const [showForm, setShowForm] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<EmployeeRow | null>(null);
  const [importErrors, setImportErrors] = useState<{ row: number; message: string }[]>([]);
  // Client notes, 2026-09-17 — once a list is in, the next step is on the page.
  const [showNextSteps, setShowNextSteps] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);

  const { data: employees = [], isLoading } = useQuery({
    queryKey: ["org-employees"],
    queryFn: fetchEmployees,
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["org-employees"] });

  const { mutate: save, isPending: isSaving } = useMutation({
    mutationFn: () =>
      upsertEmployee(
        {
          fullName: draft.fullName,
          email: draft.email,
          department: draft.department,
          dateOfBirth: draft.dateOfBirth || null,
          startDate: draft.startDate || null,
        },
        editing?.id
      ),
    onSuccess: (result) => {
      if (result.success) {
        toast.success(editing ? t("toastUpdated") : t("toastAdded"));
        setShowForm(false);
        setEditing(null);
        setDraft(blankDraft);
        refresh();
      } else {
        toast.error(result.error ?? tCommon("error"));
      }
    },
  });

  const { mutate: remove } = useMutation({
    mutationFn: (id: string) => deleteEmployee(id),
    onSuccess: (result) => {
      if (result.success) {
        toast.success(t("toastRemoved"));
        refresh();
      } else toast.error(result.error ?? tCommon("error"));
      setDeleteTarget(null);
    },
  });

  const { mutate: importFile, isPending: isImporting } = useMutation({
    mutationFn: (file: { base64: string; name: string }) => importEmployeesFile(file),
    onSuccess: (result) => {
      setImportErrors(result.rowErrors);
      if (!result.success) {
        toast.error(result.error ?? t("toastImportError"));
        return;
      }
      // #26 — say plainly what happened, including what was skipped and why.
      const parts = [t("importAdded", { count: result.added })];
      if (result.skipped > 0) parts.push(t("importSkipped", { count: result.skipped }));
      if (result.rowErrors.length > 0)
        parts.push(t("importFailed", { count: result.rowErrors.length }));
      toast.success(parts.join(" · "));
      setShowNextSteps(result.added > 0 || result.skipped > 0);
      refresh();
    },
  });

  const handleTemplate = async () => {
    setIsDownloading(true);
    try {
      const file = await downloadEmployeeTemplate();
      downloadBase64(file.filename, file.base64, XLSX_MIME);
    } catch {
      toast.error(tCommon("error"));
    } finally {
      setIsDownloading(false);
    }
  };

  // A package chosen on the business landing page rides along from registration.
  const goToSend = (extra: string) => {
    const pkg = new URLSearchParams(window.location.search).get("package");
    const query = [extra, pkg ? `package=${encodeURIComponent(pkg)}` : ""].filter(Boolean).join("&");
    router.push(`/business/send${query ? `?${query}` : ""}`);
  };

  const openEdit = (employee: EmployeeRow) => {
    setEditing(employee);
    setDraft({
      fullName: employee.fullName,
      email: employee.email,
      department: employee.department ?? "",
      dateOfBirth: employee.dateOfBirth ?? "",
      startDate: employee.startDate ?? "",
    });
    setShowForm(true);
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[28px] font-semibold text-foreground md:text-[34px]">{t("title")}</h1>
        <div className="flex gap-2">
          <Button
            variant="secondary"
            className="bg-[#f4f7f7]"
            onClick={() =>
              downloadCsv("heali_employees.csv", buildEmployeeExportCsv(employees))
            }
            disabled={employees.length === 0}
          >
            <Download className="size-4" />
            {t("exportCsv")}
          </Button>
          <Button
            onClick={() => {
              setEditing(null);
              setDraft(blankDraft);
              setShowForm(true);
            }}
          >
            <Plus className="size-4" />
            {t("addEmployee")}
          </Button>
        </div>
      </div>

      {/* #26 — bulk upload card */}
      <div className="flex flex-col gap-3 rounded-[14px] border border-border bg-white p-5">
        <h2 className="text-[17px] font-medium text-foreground">{t("uploadTitle")}</h2>
        <p className="text-[14px] text-muted-foreground">{t("uploadHint")}</p>
        {/* Client notes, 2026-09-17 — only the site's own template imports cleanly. */}
        <p className="text-[14px] font-semibold text-foreground">{t("uploadTemplateOnly")}</p>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            className="bg-[#f4f7f7]"
            onClick={handleTemplate}
            disabled={isDownloading}
          >
            {isDownloading ? <Spinner size="sm" /> : <Download className="size-4" />}
            {t("downloadTemplate")}
          </Button>
          <Button onClick={() => fileInput.current?.click()} disabled={isImporting}>
            {isImporting ? <Spinner size="sm" /> : <Upload className="size-4" />}
            {t("uploadCsv")}
          </Button>
          <input
            ref={fileInput}
            type="file"
            accept=".xlsx,.csv"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              const base64 = await new Promise<string>((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
                reader.onerror = () => reject(reader.error);
                reader.readAsDataURL(file);
              });
              importFile({ base64, name: file.name });
              e.target.value = ""; // let the same file be re-uploaded after a fix
            }}
          />
        </div>

        {/* #26.1 — row-level errors so the user knows which line to fix */}
        {importErrors.length > 0 && (
          <div className="rounded-[10px] border border-destructive/30 bg-destructive/5 p-3">
            <p className="mb-1 text-[14px] font-medium text-destructive">
              {t("importFailedRows", { count: importErrors.length })}
            </p>
            <ul className="flex flex-col gap-0.5">
              {importErrors.slice(0, 8).map((err) => (
                <li key={err.row} className="text-[13px] text-destructive">
                  {t("importRowError", { row: err.row, message: err.message })}
                </li>
              ))}
              {importErrors.length > 8 && (
                <li className="text-[13px] text-destructive">
                  {t("importMoreRows", { count: importErrors.length - 8 })}
                </li>
              )}
            </ul>
          </div>
        )}
      </div>

      {/* Client notes, 2026-09-17 — the next step, right after the list is in. */}
      {showNextSteps && (
        <div className="flex flex-col gap-3 rounded-[14px] border border-primary/30 bg-primary/5 p-5">
          <h2 className="text-[17px] font-medium text-foreground">{t("nextStepsTitle")}</h2>
          <p className="text-[14px] text-muted-foreground">{t("nextStepsBody")}</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => goToSend("")}>
              <Send className="size-4" />
              {t("nextSendGift")}
            </Button>
            <Button variant="secondary" className="bg-white" onClick={() => goToSend("schedule=1")}>
              <CalendarClock className="size-4" />
              {t("nextScheduleGift")}
            </Button>
            <Button variant="secondary" className="bg-white" onClick={() => goToSend("greeting=1")}>
              <Heart className="size-4" />
              {t("nextAddGreeting")}
            </Button>
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="flex justify-center py-16">
          <Spinner />
        </div>
      ) : employees.length === 0 ? (
        <EmptyState title={t("emptyTitle")} description={t("emptyDescription")} />
      ) : (
        <div className="overflow-x-auto rounded-[14px] border border-border bg-white">
          <table className="w-full min-w-[720px] text-[14px]">
            <thead>
              <tr className="border-b border-border text-[12px] uppercase tracking-wide text-muted-foreground">
                <th className="px-4 py-3 text-right font-semibold">{t("fullName")}</th>
                <th className="px-4 py-3 text-right font-semibold">{t("email")}</th>
                <th className="px-4 py-3 text-right font-semibold">{t("department")}</th>
                <th className="px-4 py-3 text-right font-semibold">{t("dateOfBirth")}</th>
                <th className="px-4 py-3 text-right font-semibold">{t("startDateShort")}</th>
                <th className="px-4 py-3 text-right font-semibold">{t("actions")}</th>
              </tr>
            </thead>
            <tbody>
              {employees.map((employee) => (
                <tr key={employee.id} className="border-b border-border last:border-0">
                  <td className="px-4 py-3 text-foreground">{employee.fullName}</td>
                  <td className="px-4 py-3 text-muted-foreground">{employee.email}</td>
                  <td className="px-4 py-3 text-foreground">{employee.department ?? "—"}</td>
                  <td className="px-4 py-3 tabular-nums text-muted-foreground">
                    {formatDate(employee.dateOfBirth)}
                  </td>
                  <td className="px-4 py-3 tabular-nums text-muted-foreground">
                    {formatDate(employee.startDate)}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => openEdit(employee)}
                        aria-label={t("editAria", { name: employee.fullName })}
                        className="text-primary hover:opacity-70"
                      >
                        <Pencil className="size-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(employee)}
                        aria-label={t("removeAria", { name: employee.fullName })}
                        className="text-destructive hover:opacity-70"
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-black/40"
            onClick={() => setShowForm(false)}
            aria-hidden="true"
          />
          <div className="relative w-full max-w-[480px] rounded-[16px] bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-start justify-between">
              <h2 className="text-[20px] font-semibold text-foreground">
                {editing ? t("editTitle") : t("addEmployee")}
              </h2>
              <button
                type="button"
                onClick={() => setShowForm(false)}
                aria-label={tCommon("close")}
              >
                <X className="size-5 text-muted-foreground" />
              </button>
            </div>

            <div className="flex flex-col gap-4">
              <FormField label={t("fullName")} htmlFor="fullName" required>
                <Input
                  id="fullName"
                  value={draft.fullName}
                  onChange={(e) => setDraft({ ...draft, fullName: e.target.value })}
                />
              </FormField>
              <FormField label={t("email")} htmlFor="email" required>
                <Input
                  id="email"
                  type="email"
                  value={draft.email}
                  onChange={(e) => setDraft({ ...draft, email: e.target.value })}
                />
              </FormField>
              <FormField label={t("department")} htmlFor="department">
                <Input
                  id="department"
                  value={draft.department}
                  onChange={(e) => setDraft({ ...draft, department: e.target.value })}
                />
              </FormField>
              <FormField label={t("dateOfBirth")} htmlFor="dateOfBirth">
                <Input
                  id="dateOfBirth"
                  type="date"
                  value={draft.dateOfBirth}
                  onChange={(e) => setDraft({ ...draft, dateOfBirth: e.target.value })}
                />
              </FormField>
              <FormField label={t("startDateLabel")} htmlFor="startDate">
                <Input
                  id="startDate"
                  type="date"
                  value={draft.startDate}
                  onChange={(e) => setDraft({ ...draft, startDate: e.target.value })}
                />
              </FormField>

              <div className="mt-2 flex gap-3">
                <Button className="flex-1" onClick={() => save()} disabled={isSaving}>
                  {isSaving ? <Spinner size="sm" /> : tCommon("save")}
                </Button>
                <Button
                  variant="secondary"
                  className="bg-[#f4f7f7]"
                  onClick={() => setShowForm(false)}
                >
                  {tCommon("cancel")}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {deleteTarget && (
        <ConfirmDialog
          open
          onOpenChange={(next) => {
            if (!next) setDeleteTarget(null);
          }}
          title={t("removeTitle")}
          description={t("removeDescription", { name: deleteTarget.fullName })}
          confirmLabel={t("removeConfirm")}
          destructive
          onConfirm={() => remove(deleteTarget.id)}
        />
      )}
    </div>
  );
}

function formatDate(iso: string | null) {
  if (!iso) return "—";
  const [y, m, d] = iso.split("-");
  return d && m && y ? `${d}/${m}/${y}` : iso;
}
