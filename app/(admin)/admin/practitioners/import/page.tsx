"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ArrowRight, Download, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { downloadBase64, XLSX_MIME } from "@/lib/download";
import {
  downloadPractitionerTemplate,
  importPractitioners,
  type ImportRowResult,
} from "./actions";

/**
 * Therapists created per request. Each one means a login, a profile, a photo
 * download and an email, so a few hundred in one request would outrun the
 * server's time limit; small batches, one after another, never do.
 */
const BATCH_SIZE = 10;

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** Bulk therapist import — admin requirements, 2026-09 (section 7). */
export default function PractitionerImportPage() {
  const t = useTranslations("adminPanel.import");
  const tc = useTranslations("common");
  const router = useRouter();
  const [fileBase64, setFileBase64] = useState<string | null>(null);
  const [fileName, setFileName] = useState("");
  const [rows, setRows] = useState<ImportRowResult[] | null>(null);
  const [created, setCreated] = useState<number | null>(null);
  const [busy, setBusy] = useState<"template" | "preview" | "import" | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  // Leaving mid-import stops it between batches, so the browser asks first.
  useEffect(() => {
    if (busy !== "import") return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  const handleTemplate = async () => {
    setBusy("template");
    try {
      const file = await downloadPractitionerTemplate();
      downloadBase64(file.filename, file.base64, XLSX_MIME);
    } catch {
      toast.error(tc("error"));
    } finally {
      setBusy(null);
    }
  };

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy("preview");
    setCreated(null);
    try {
      const base64 = await readAsBase64(file);
      const result = await importPractitioners(base64, false);
      if (!result.success) {
        toast.error(result.error ?? tc("error"));
        setRows(null);
        setFileBase64(null);
      } else {
        setRows(result.rows);
        setFileBase64(base64);
        setFileName(file.name);
      }
    } catch {
      toast.error(tc("error"));
    } finally {
      setBusy(null);
    }
  };

  const handleImport = async () => {
    if (!fileBase64 || !rows) return;
    const toCreate = rows.filter((r) => r.status === "ok").map((r) => r.row);
    if (toCreate.length === 0) return;

    setBusy("import");
    setProgress({ done: 0, total: toCreate.length });
    const merged = new Map(rows.map((r) => [r.row, r]));
    let createdCount = 0;
    let failed = false;
    try {
      for (let i = 0; i < toCreate.length; i += BATCH_SIZE) {
        const batch = toCreate.slice(i, i + BATCH_SIZE);
        const result = await importPractitioners(fileBase64, true, batch);
        if (!result.success) {
          toast.error(result.error ?? tc("error"));
          failed = true;
          break;
        }
        for (const r of result.rows) merged.set(r.row, r);
        createdCount += result.created;
        setRows([...merged.values()].sort((a, b) => a.row - b.row));
        setProgress({ done: i + batch.length, total: toCreate.length });
      }
    } catch {
      // Batches already done stay done — uploading the file again skips those
      // therapists as already registered.
      toast.error(tc("error"));
      failed = true;
    } finally {
      setCreated(createdCount);
      if (!failed) toast.success(t("done", { count: createdCount }));
      setBusy(null);
      setProgress(null);
    }
  };

  const valid = rows?.filter((r) => r.status === "ok").length ?? 0;

  return (
    <div>
      <button onClick={() => router.push("/admin/practitioners")} className="mb-6 flex items-center gap-2 text-muted-foreground hover:text-black">
        <ArrowRight className="size-4" /> {t("back")}
      </button>
      <h1 className="mb-2 text-[28px] font-bold text-black md:text-[36px]">{t("title")}</h1>
      <p className="mb-6 max-w-[760px] text-[14px] text-muted-foreground">{t("subtitle")}</p>

      <div className="mb-6 grid gap-4 md:grid-cols-2">
        <div className="rounded-[12px] border border-border bg-white p-5">
          <h2 className="mb-2 text-[16px] font-semibold text-black">{t("step1")}</h2>
          <p className="mb-4 text-[13px] text-muted-foreground">{t("step1Body")}</p>
          <Button variant="secondary" className="gap-2 bg-[#f4f7f7]" disabled={busy !== null} onClick={handleTemplate}>
            {busy === "template" ? <Spinner size="sm" /> : <Download className="size-4" />}
            {t("downloadTemplate")}
          </Button>
        </div>
        <div className="rounded-[12px] border border-border bg-white p-5">
          <h2 className="mb-2 text-[16px] font-semibold text-black">{t("step2")}</h2>
          <p className="mb-4 text-[13px] text-muted-foreground">{t("step2Body")}</p>
          <label className={cn("inline-flex h-10 cursor-pointer items-center gap-2 rounded-[10px] bg-primary px-4 text-[14px] text-white", busy !== null && "pointer-events-none opacity-60")}>
            {busy === "preview" ? <Spinner size="sm" className="border-white/30 border-t-white" /> : <Upload className="size-4" />}
            {t("chooseFile")}
            <input
              type="file"
              accept=".xlsx"
              className="hidden"
              onChange={(e) => {
                void handleFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </label>
          {fileName && <p className="mt-2 text-[13px] text-muted-foreground" dir="ltr">{fileName}</p>}
        </div>
      </div>

      {rows && (
        <div className="rounded-[12px] border border-border bg-white p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-[16px] font-semibold text-black">
              {progress
                ? t("progress", { done: progress.done, total: progress.total })
                : created === null
                  ? t("previewTitle", { valid, total: rows.length })
                  : t("resultTitle", { count: created })}
            </h2>
            {created === null && (
              <Button disabled={valid === 0 || busy !== null} onClick={handleImport} className="gap-2 bg-accent text-black">
                {busy === "import" && <Spinner size="sm" />}
                {t("importN", { count: valid })}
              </Button>
            )}
          </div>
          {progress && (
            <div className="mb-3 h-2 w-full overflow-hidden rounded-full bg-[#f1f5f4]">
              <div
                className="h-full rounded-full bg-primary transition-[width]"
                style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }}
              />
            </div>
          )}
          <p className="mb-3 text-[13px] text-muted-foreground">{t("notes")}</p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-[14px]">
              <thead>
                <tr className="border-b border-border text-[13px] text-muted-foreground">
                  <th className="py-2 text-start font-medium">{t("colRow")}</th>
                  <th className="py-2 text-start font-medium">{t("colName")}</th>
                  <th className="py-2 text-start font-medium">{t("colEmail")}</th>
                  <th className="py-2 text-start font-medium">{t("colStatus")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.row} className="border-b border-border/50 align-top last:border-0">
                    <td className="py-2 tabular-nums text-muted-foreground">{r.row}</td>
                    <td className="py-2 text-black">{r.name || "—"}</td>
                    <td className="py-2 text-muted-foreground" dir="ltr">{r.email || "—"}</td>
                    <td className="py-2">
                      <span
                        className={cn(
                          "rounded-full px-2.5 py-0.5 text-[12px]",
                          r.status === "error" ? "bg-destructive/10 text-destructive" : "bg-[#e0ffed] text-[#0d8a27]"
                        )}
                      >
                        {t(`status.${r.status}`)}
                      </span>
                      {r.messages.length > 0 && (
                        <ul className="mt-1 list-disc ps-5 text-[12px] text-destructive">
                          {r.messages.map((m, i) => <li key={i}>{m}</li>)}
                        </ul>
                      )}
                      {r.warnings && r.warnings.length > 0 && (
                        <ul className="mt-1 list-disc ps-5 text-[12px] text-[#9A6700]">
                          {r.warnings.map((m, i) => <li key={i}>{m}</li>)}
                        </ul>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
