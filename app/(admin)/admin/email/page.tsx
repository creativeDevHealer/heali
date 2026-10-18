"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { RefreshCw, Save, Send } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import type { ManagedLifecycleCopy } from "@/lib/email/managed-lifecycle";
import { fetchEmailAdminData, retryNewsletter, saveEmailTemplates, sendNewsletter } from "./actions";

const KINDS = [
  { value: "lifecycle_welcome_followup", label: "kindWelcome" },
  { value: "lifecycle_first_treatment", label: "kindFirstTreatment" },
  { value: "lifecycle_package_midpoint", label: "kindMidpoint" },
  { value: "lifecycle_package_finished", label: "kindFinished" },
] as const;

export default function AdminEmailPage() {
  const t = useTranslations("adminEmail");
  const [tab, setTab] = useState<"newsletter" | "templates">("newsletter");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [audience, setAudience] = useState<"all" | "he" | "en">("all");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<ManagedLifecycleCopy[] | null>(null);
  const [kind, setKind] = useState<string>(KINDS[0].value);
  const [locale, setLocale] = useState<"he" | "en">("he");
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["admin-email"], queryFn: fetchEmailAdminData, refetchInterval: 15000,
  });
  const templates = draft ?? data?.templates ?? [];
  const current = templates.find((row) => row.kind === kind && row.locale === locale)
    ?? { kind, locale, subject: "", introduction: "" };
  const recipientCount = data?.signupCounts[audience] ?? 0;

  const updateTemplate = (field: "subject" | "introduction", value: string) => {
    setDraft((previous) => {
      const rows = previous ?? data?.templates ?? [];
      return [...rows.filter((row) => row.kind !== kind || row.locale !== locale), { ...current, [field]: value }];
    });
  };
  const saveTemplates = async () => {
    setBusy(true);
    const result = await saveEmailTemplates(templates);
    setBusy(false);
    if (result.success) {
      toast.success(t("saved"));
      setDraft(null);
      void refetch();
    } else toast.error(t("saveFailed"));
  };
  const send = async () => {
    setBusy(true);
    const result = await sendNewsletter({ requestId: crypto.randomUUID(), subject, body, localeFilter: audience });
    setBusy(false);
    setConfirmOpen(false);
    if (result.success) {
      toast.success(t("queued", { count: result.recipientCount ?? recipientCount }));
      setSubject("");
      setBody("");
      void refetch();
    } else toast.error(result.error ?? t("sendFailed"));
  };

  return (
    <main className="mx-auto w-full max-w-[1100px] px-4 py-6 md:px-8">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[26px] font-semibold text-foreground">{t("title")}</h1>
        <Button variant="secondary" size="icon" title={t("refresh")} aria-label={t("refresh")} onClick={() => void refetch()}><RefreshCw className="size-4" /></Button>
      </header>
      <div role="tablist" className="mb-6 flex border-b border-border">
        {(["newsletter", "templates"] as const).map((value) => (
          <button key={value} role="tab" aria-selected={tab === value} onClick={() => setTab(value)}
            className={`min-h-11 border-b-2 px-4 text-[15px] ${tab === value ? "border-primary font-semibold text-primary" : "border-transparent text-muted-foreground"}`}>
            {t(value === "newsletter" ? "newsletterTab" : "templatesTab")}
          </button>
        ))}
      </div>
      {isLoading ? <Spinner /> : error ? <p role="alert" className="text-destructive">{t("loadFailed")}</p> : tab === "newsletter" ? (
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(320px,0.8fr)]">
          <section className="min-w-0 space-y-4">
            <h2 className="text-[18px] font-semibold">{t("compose")}</h2>
            <label className="block text-[14px] font-medium">{t("audience")}
              <select value={audience} onChange={(e) => setAudience(e.target.value as typeof audience)} className="mt-1 h-11 w-full rounded-[6px] border border-border-input bg-white px-3">
                <option value="all">{t("audienceAll")}</option>
                <option value="he">{t("audienceHebrew")}</option>
                <option value="en">{t("audienceEnglish")}</option>
              </select>
            </label>
            <p className="text-[13px] text-muted-foreground">{t("recipientCount", { count: recipientCount })}</p>
            <label className="block text-[14px] font-medium">{t("subject")}
              <input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={160} className="mt-1 h-11 w-full rounded-[6px] border border-border-input bg-white px-3" />
            </label>
            <label className="block text-[14px] font-medium">{t("message")}
              <textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={10000} rows={10} className="mt-1 w-full rounded-[6px] border border-border-input bg-white p-3" />
            </label>
            <Button onClick={() => setConfirmOpen(true)} disabled={!subject.trim() || !body.trim() || recipientCount === 0}>
              <Send className="size-4" />{t("send")}
            </Button>
          </section>
          <section className="min-w-0">
            <h2 className="mb-3 text-[18px] font-semibold">{t("campaigns")}</h2>
            <div className="divide-y divide-border border-y border-border">
              {data?.campaigns.length ? data.campaigns.map((campaign) => (
                <div key={campaign.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-[13px]">
                  <div className="min-w-0"><p className="font-medium break-words">{campaign.subject}</p>
                    <p className="text-muted-foreground">{new Date(campaign.createdAt).toLocaleString()} · {t("progress", { sent: campaign.sent, count: campaign.recipients })}</p>
                    {campaign.failed > 0 && <p className="text-destructive">{t("failedCount", { count: campaign.failed })}</p>}
                  </div>
                  <div className="flex items-center gap-2"><span>{t(`status_${campaign.status}`)}</span>
                    {(campaign.status === "partial" || campaign.status === "queued") && <Button size="icon" variant="ghost" title={t("retry")} aria-label={t("retry")} onClick={async () => { const result = await retryNewsletter(campaign.id); if (result.success) void refetch(); else toast.error(t("sendFailed")); }}><RefreshCw className="size-4" /></Button>}
                  </div>
                </div>
              )) : <p className="py-5 text-[14px] text-muted-foreground">{t("noCampaigns")}</p>}
            </div>
          </section>
        </div>
      ) : (
        <section className="max-w-[720px] space-y-5">
          <h2 className="text-[18px] font-semibold">{t("automaticTitle")}</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-[14px] font-medium">{t("emailType")}
              <select value={kind} onChange={(e) => setKind(e.target.value)} className="mt-1 h-11 w-full rounded-[6px] border border-border-input bg-white px-3">
                {KINDS.map((item) => <option key={item.value} value={item.value}>{t(item.label)}</option>)}
              </select>
            </label>
            <label className="text-[14px] font-medium">{t("language")}
              <select value={locale} onChange={(e) => setLocale(e.target.value as typeof locale)} className="mt-1 h-11 w-full rounded-[6px] border border-border-input bg-white px-3">
                <option value="he">{t("audienceHebrew")}</option><option value="en">{t("audienceEnglish")}</option>
              </select>
            </label>
          </div>
          <label className="block text-[14px] font-medium">{t("subjectOverride")}
            <input value={current.subject} onChange={(e) => updateTemplate("subject", e.target.value)} maxLength={160} className="mt-1 h-11 w-full rounded-[6px] border border-border-input bg-white px-3" />
          </label>
          <label className="block text-[14px] font-medium">{t("introduction")}
            <textarea value={current.introduction} onChange={(e) => updateTemplate("introduction", e.target.value)} maxLength={2000} rows={6} className="mt-1 w-full rounded-[6px] border border-border-input bg-white p-3" />
          </label>
          <p className="text-[13px] text-muted-foreground">{t("templateNote")}</p>
          <Button onClick={saveTemplates} disabled={busy || draft === null}><Save className="size-4" />{t("save")}</Button>
        </section>
      )}
      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent><DialogHeader><DialogTitle>{t("confirmTitle")}</DialogTitle></DialogHeader>
          <p className="text-[14px]">{t("confirmBody", { count: recipientCount })}</p>
          <div className="flex gap-3"><Button onClick={() => void send()} disabled={busy}>{busy ? <Spinner size="sm" /> : t("send")}</Button><Button variant="secondary" onClick={() => setConfirmOpen(false)} disabled={busy}>{t("cancel")}</Button></div>
        </DialogContent>
      </Dialog>
    </main>
  );
}
