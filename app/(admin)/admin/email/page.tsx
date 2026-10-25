"use client";

import { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { RefreshCw, Save, Send } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import type { ManagedLifecycleCopy } from "@/lib/email/managed-lifecycle";
import type { NewsletterAudience } from "@/lib/email/newsletter-audiences";
import {
  MANAGED_AUTOMATIC_KINDS,
  MANAGED_LIFECYCLE_KINDS,
  REPLACES_INTRO_KINDS,
} from "@/lib/email/managed-kinds";
import {
  countNewsletterAudience,
  fetchEmailAdminData,
  previewEmailTemplate,
  retryNewsletter,
  saveEmailTemplates,
  sendNewsletter,
} from "./actions";

type AudienceKind = NewsletterAudience["kind"];
type LocaleFilter = "all" | "he" | "en";

const AUDIENCE_KINDS: AudienceKind[] = ["subscribers", "patients", "practitioners"];
const FIELD = "mt-1 h-11 w-full min-w-0 rounded-[6px] border border-border-input bg-white px-3";
const LABEL = "block min-w-0 text-[14px] font-medium";

/** The value, once it has stopped changing for `delay` ms — for the live count and preview. */
function useSettled<T>(value: T, delay: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

/** A rendered email, isolated: no scripts, no navigation of the admin page. */
function previewDocument(html: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;padding:12px;background:#fff}img{max-width:100%;height:auto}</style></head><body>${html}</body></html>`;
}

export default function AdminEmailPage() {
  const t = useTranslations("adminEmail");
  const ta = useTranslations("adminEmail.audiences");
  const tm = useTranslations("adminEmail.automatic");
  const [tab, setTab] = useState<"newsletter" | "templates">("newsletter");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<ManagedLifecycleCopy[] | null>(null);
  const [kind, setKind] = useState<string>(MANAGED_AUTOMATIC_KINDS[0]);
  const [locale, setLocale] = useState<"he" | "en">("he");

  // Audience — client notes 2026-10-25: subscribers, or patients / therapists by filter.
  const [audienceKind, setAudienceKind] = useState<AudienceKind>("subscribers");
  const [localeFilter, setLocaleFilter] = useState<LocaleFilter>("all");
  const [city, setCity] = useState("");
  const [packageId, setPackageId] = useState("");
  const [purchasedFrom, setPurchasedFrom] = useState("");
  const [purchasedTo, setPurchasedTo] = useState("");
  const [domainId, setDomainId] = useState("");
  const [approvedOnly, setApprovedOnly] = useState(true);

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["admin-email"], queryFn: fetchEmailAdminData, refetchInterval: 15000,
  });

  const audience = useMemo<NewsletterAudience>(() => {
    if (audienceKind === "patients") {
      return {
        kind: "patients", city: city.trim() || undefined, packageId: packageId || undefined,
        purchasedFrom: purchasedFrom || undefined, purchasedTo: purchasedTo || undefined,
        domainId: domainId || undefined,
      };
    }
    if (audienceKind === "practitioners") {
      return { kind: "practitioners", city: city.trim() || undefined, domainId: domainId || undefined, approvedOnly };
    }
    return { kind: "subscribers" };
  }, [audienceKind, city, packageId, purchasedFrom, purchasedTo, domainId, approvedOnly]);
  const rangeInvalid = audienceKind === "patients" && !!purchasedFrom && !!purchasedTo && purchasedFrom > purchasedTo;
  const audienceKey = useSettled(JSON.stringify(audience), 400);
  const countQuery = useQuery({
    queryKey: ["admin-email-audience-count", audienceKey, localeFilter],
    queryFn: () => countNewsletterAudience(JSON.parse(audienceKey) as NewsletterAudience, localeFilter),
    enabled: tab === "newsletter" && !rangeInvalid,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
  const counting = countQuery.isFetching || audienceKey !== JSON.stringify(audience);
  const recipientCount = countQuery.data?.success ? countQuery.data.count : 0;
  const accountsBlocked = audienceKind !== "subscribers" && data?.accountAudiencesReady === false;

  const templates = draft ?? data?.templates ?? [];
  const current = templates.find((row) => row.kind === kind && row.locale === locale)
    ?? { kind, locale, subject: "", introduction: "" };
  const replaces = REPLACES_INTRO_KINDS.has(kind);
  const previewKey = useSettled(JSON.stringify({ kind, locale, subject: current.subject, introduction: current.introduction }), 400);
  const previewQuery = useQuery({
    queryKey: ["admin-email-preview", previewKey],
    queryFn: () => previewEmailTemplate(JSON.parse(previewKey) as ManagedLifecycleCopy),
    enabled: tab === "templates",
    placeholderData: keepPreviousData,
    staleTime: Infinity,
  });

  const changeAudienceKind = (next: AudienceKind) => {
    setAudienceKind(next);
    // Filters mean different things per audience (a patient's city vs a clinic city).
    setCity(""); setPackageId(""); setPurchasedFrom(""); setPurchasedTo(""); setDomainId(""); setApprovedOnly(true);
  };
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
    const result = await sendNewsletter({ requestId: crypto.randomUUID(), subject, body, localeFilter, audience });
    setBusy(false);
    setConfirmOpen(false);
    if (result.success) {
      toast.success(ta("queued", { count: result.recipientCount ?? recipientCount }));
      setSubject("");
      setBody("");
      void refetch();
    } else toast.error(result.error ?? t("sendFailed"));
  };

  const options = data?.options;
  const cityField = audienceKind !== "subscribers" && (
    <label className={LABEL}>{ta("city")}
      <input value={city} onChange={(e) => setCity(e.target.value)} maxLength={80} list="admin-email-cities"
        placeholder={ta("cityPlaceholder")} className={FIELD} />
      <datalist id="admin-email-cities">{options?.cities.map((name) => <option key={name} value={name} />)}</datalist>
      <span className="mt-1 block text-[12px] font-normal text-muted-foreground">
        {ta(audienceKind === "patients" ? "cityHintPatients" : "cityHintPractitioners")}
      </span>
    </label>
  );
  const domainField = audienceKind !== "subscribers" && (
    <label className={LABEL}>{ta(audienceKind === "patients" ? "domainPatients" : "domainPractitioners")}
      <select value={domainId} onChange={(e) => setDomainId(e.target.value)} className={FIELD}>
        <option value="">{ta("anyDomain")}</option>
        {options?.domains.map((domain) => <option key={domain.id} value={domain.id}>{domain.name}</option>)}
      </select>
    </label>
  );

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
            <div className="grid gap-3 sm:grid-cols-2">
              <label className={LABEL}>{t("audience")}
                <select value={audienceKind} onChange={(e) => changeAudienceKind(e.target.value as AudienceKind)} className={FIELD}>
                  {AUDIENCE_KINDS.map((value) => <option key={value} value={value}>{ta(`kind_${value}`)}</option>)}
                </select>
              </label>
              <label className={LABEL}>{ta("language")}
                <select value={localeFilter} onChange={(e) => setLocaleFilter(e.target.value as LocaleFilter)} className={FIELD}>
                  <option value="all">{ta("languageAll")}</option>
                  <option value="he">{ta("languageHe")}</option>
                  <option value="en">{ta("languageEn")}</option>
                </select>
              </label>
            </div>
            {audienceKind !== "subscribers" && (
              <fieldset className="min-w-0 space-y-3 rounded-[8px] border border-border p-3 sm:p-4">
                <legend className="px-1 text-[14px] font-semibold">{ta("filtersTitle")}</legend>
                <p className="text-[12px] text-muted-foreground">{ta("filtersHint")}</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  {cityField}
                  {domainField}
                </div>
                {audienceKind === "patients" && (
                  <>
                    <label className={LABEL}>{ta("package")}
                      <select value={packageId} onChange={(e) => setPackageId(e.target.value)} className={FIELD}>
                        <option value="">{ta("anyPackage")}</option>
                        {options?.packages.map((pkg) => <option key={pkg.id} value={pkg.id}>{pkg.name}</option>)}
                      </select>
                    </label>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className={LABEL}>{ta("purchasedFrom")}
                        <input type="date" value={purchasedFrom} max={purchasedTo || undefined} onChange={(e) => setPurchasedFrom(e.target.value)} className={FIELD} />
                      </label>
                      <label className={LABEL}>{ta("purchasedTo")}
                        <input type="date" value={purchasedTo} min={purchasedFrom || undefined} onChange={(e) => setPurchasedTo(e.target.value)} className={FIELD} />
                      </label>
                    </div>
                    <p className="text-[12px] text-muted-foreground">{ta("purchaseHint")}</p>
                    {rangeInvalid && <p role="alert" className="text-[13px] text-destructive">{ta("dateRangeInvalid")}</p>}
                  </>
                )}
                {audienceKind === "practitioners" && (
                  <label className="flex min-h-11 items-center gap-2 text-[14px]">
                    <input type="checkbox" checked={approvedOnly} onChange={(e) => setApprovedOnly(e.target.checked)} className="size-4 accent-primary" />
                    {ta("approvedOnly")}
                  </label>
                )}
              </fieldset>
            )}
            <div aria-live="polite" className="space-y-1">
              <p className="flex items-center gap-2 text-[14px] font-medium">
                {counting && <Spinner size="sm" />}
                {countQuery.data && !countQuery.data.success ? <span className="text-destructive">{ta("countFailed")}</span>
                  : <span>{ta("recipients", { count: recipientCount })}</span>}
              </p>
              <p className="text-[12px] text-muted-foreground">{ta("consentNote")}</p>
              {accountsBlocked && <p role="alert" className="text-[13px] text-destructive">{ta("migrationNeeded")}</p>}
            </div>
            <label className={LABEL}>{t("subject")}
              <input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={160} className={FIELD} />
            </label>
            <label className={LABEL}>{t("message")}
              <textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={10000} rows={10} className="mt-1 w-full min-w-0 rounded-[6px] border border-border-input bg-white p-3" />
            </label>
            <Button onClick={() => setConfirmOpen(true)}
              disabled={!subject.trim() || !body.trim() || counting || recipientCount === 0 || rangeInvalid || accountsBlocked}>
              <Send className="size-4" />{t("send")}
            </Button>
          </section>
          <section className="min-w-0">
            <h2 className="mb-3 text-[18px] font-semibold">{t("campaigns")}</h2>
            <div className="divide-y divide-border border-y border-border">
              {data?.campaigns.length ? data.campaigns.map((campaign) => (
                <div key={campaign.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-[13px]">
                  <div className="min-w-0"><p className="font-medium break-words">{campaign.subject}</p>
                    <p className="text-muted-foreground">{ta(`kind_${campaign.audience}`)} · {new Date(campaign.createdAt).toLocaleString()} · {t("progress", { sent: campaign.sent, count: campaign.recipients })}</p>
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
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <section className="min-w-0 space-y-5">
            <h2 className="text-[18px] font-semibold">{tm("title")}</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className={LABEL}>{t("emailType")}
                <select value={kind} onChange={(e) => setKind(e.target.value)} className={FIELD}>
                  <optgroup label={tm("groupAccount")}>
                    {MANAGED_AUTOMATIC_KINDS.map((value) => <option key={value} value={value}>{tm(`kind_${value}`)}</option>)}
                  </optgroup>
                  <optgroup label={tm("groupFollowUp")}>
                    {MANAGED_LIFECYCLE_KINDS.map((value) => <option key={value} value={value}>{tm(`kind_${value}`)}</option>)}
                  </optgroup>
                </select>
              </label>
              <label className={LABEL}>{t("language")}
                <select value={locale} onChange={(e) => setLocale(e.target.value as typeof locale)} className={FIELD}>
                  <option value="he">{ta("languageHe")}</option><option value="en">{ta("languageEn")}</option>
                </select>
              </label>
            </div>
            <label className={LABEL}>{t("subjectOverride")}
              <input value={current.subject} onChange={(e) => updateTemplate("subject", e.target.value)} maxLength={160}
                placeholder={tm("subjectPlaceholder")} className={FIELD} />
              {kind === "auth_verification_code" && (
                <span className="mt-1 block text-[12px] font-normal text-muted-foreground">{tm("codeHint", { placeholder: "{code}" })}</span>
              )}
            </label>
            <label className={LABEL}>{tm(replaces ? "introLabelReplace" : "introLabelAdd")}
              <textarea value={current.introduction} onChange={(e) => updateTemplate("introduction", e.target.value)} maxLength={2000} rows={6}
                placeholder={tm("introPlaceholder")} className="mt-1 w-full min-w-0 rounded-[6px] border border-border-input bg-white p-3" />
            </label>
            <p className="text-[13px] text-muted-foreground">{tm(replaces ? "noteReplace" : "noteAdd")}</p>
            <Button onClick={saveTemplates} disabled={busy || draft === null}><Save className="size-4" />{t("save")}</Button>
          </section>
          <section className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[18px] font-semibold">{tm("preview")}</h2>
              {previewQuery.isFetching && <Spinner size="sm" />}
            </div>
            <p className="text-[12px] text-muted-foreground">{tm("previewNote")}</p>
            {previewQuery.data ? (
              <>
                <p className="break-words rounded-[6px] bg-muted px-3 py-2 text-[14px]">
                  <span className="font-medium">{tm("previewSubject")}</span> <span dir="auto">{previewQuery.data.subject}</span>
                </p>
                <iframe title={tm("previewFrameTitle")} sandbox="" srcDoc={previewDocument(previewQuery.data.html)}
                  className="h-[520px] w-full rounded-[8px] border border-border bg-white" />
              </>
            ) : previewQuery.isError || previewQuery.data === null ? (
              <p role="alert" className="text-[14px] text-destructive">{tm("previewFailed")}</p>
            ) : <Spinner />}
          </section>
        </div>
      )}
      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent><DialogHeader><DialogTitle>{t("confirmTitle")}</DialogTitle></DialogHeader>
          <p className="text-[14px]">{ta("confirmBody", { count: recipientCount, audience: ta(`kind_${audienceKind}`) })}</p>
          <div className="flex flex-wrap gap-3"><Button onClick={() => void send()} disabled={busy}>{busy ? <Spinner size="sm" /> : t("send")}</Button><Button variant="secondary" onClick={() => setConfirmOpen(false)} disabled={busy}>{t("cancel")}</Button></div>
        </DialogContent>
      </Dialog>
    </main>
  );
}
