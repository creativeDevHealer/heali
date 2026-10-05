"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Search, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { FormField } from "@/components/ui/form-field";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "sonner";
import { useLocale, useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { createPatientAccount, fetchAdminPatients, type PatientStage } from "./actions";

const TABS: { key: "all" | PatientStage; labelKey: string }[] = [
  { key: "all", labelKey: "tabAll" },
  { key: "customer", labelKey: "tabCustomers" },
  { key: "never_purchased", labelKey: "tabNeverPurchased" },
  { key: "abandoned_checkout", labelKey: "tabAbandoned" },
];

const STAGE_STYLE: Record<PatientStage, string> = {
  customer: "bg-[#e0ffed] text-[#0d8a27]",
  never_purchased: "bg-[#f4f7f7] text-foreground",
  abandoned_checkout: "bg-[#FFF4D6] text-[#9A6700]",
};

export default function AdminPatientsPage() {
  const t = useTranslations("admin.patients");
  const tPanel = useTranslations("adminPanel.patients");
  const tc = useTranslations("common");
  const locale = useLocale();
  const router = useRouter();
  const queryClient = useQueryClient();
  const dateLocale = locale === "he" ? "he-IL" : "en-GB";
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<"all" | PatientStage>("all");
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({ fullName: "", email: "", phone: "", password: "" });

  const { data: patients = [], isLoading } = useQuery({
    queryKey: ["admin-patients"],
    queryFn: fetchAdminPatients,
  });

  const { mutate: create, isPending: isCreating } = useMutation({
    mutationFn: () => createPatientAccount(form),
    onSuccess: (result) => {
      if (result.success) {
        toast.success(form.password ? tPanel("createdWithPassword") : tPanel("createdWithEmail"));
        setCreateOpen(false);
        setForm({ fullName: "", email: "", phone: "", password: "" });
        queryClient.invalidateQueries({ queryKey: ["admin-patients"] });
      } else toast.error(result.error ?? tc("error"));
    },
    onError: () => toast.error(tc("error")),
  });

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: patients.length };
    for (const p of patients) c[p.stage] = (c[p.stage] ?? 0) + 1;
    return c;
  }, [patients]);

  const filtered = patients.filter(
    (p) =>
      (tab === "all" || p.stage === tab) &&
      (!search || p.fullName.includes(search) || p.email.includes(search) || p.phone.includes(search))
  );

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[28px] md:text-[36px] font-bold text-black">{t("title")}</h1>
        <Button onClick={() => setCreateOpen(true)} className="gap-2 bg-accent text-black">
          <UserPlus className="size-4" />
          {tPanel("createUser")}
        </Button>
      </div>

      {/* Admin requirements 2026-09 — who registered but never bought */}
      <div className="mb-4 flex flex-wrap gap-2">
        {TABS.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => setTab(item.key)}
            className={cn(
              "rounded-full px-4 py-2 text-[14px] transition-colors",
              tab === item.key ? "bg-primary text-white" : "border border-border bg-white text-black"
            )}
          >
            {tPanel(item.labelKey)} ({counts[item.key] ?? 0})
          </button>
        ))}
      </div>
      {tab === "abandoned_checkout" && (
        <p className="mb-4 text-[13px] text-muted-foreground">{tPanel("abandonedHint")}</p>
      )}

      <div className="relative max-w-[400px] mb-6">
        <Search className="pointer-events-none absolute top-1/2 start-3 -translate-y-1/2 size-[18px] text-muted-foreground" />
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("searchPlaceholder")} className="ps-10 h-[50px]" />
      </div>

      {isLoading ? (
        <div className="flex justify-center py-20"><Spinner /></div>
      ) : (
        <div className="rounded-[12px] border border-border bg-white overflow-x-auto">
          <table className="w-full min-w-[760px] text-[14px]">
            <thead>
              <tr className="border-b border-border text-[13px] text-muted-foreground">
                <th className="text-right py-3 px-4 font-medium">{t("colName")}</th>
                <th className="text-right py-3 px-4 font-medium">{t("colEmail")}</th>
                <th className="text-right py-3 px-4 font-medium">{tPanel("colPhone")}</th>
                <th className="text-right py-3 px-4 font-medium">{t("colJoinDate")}</th>
                <th className="text-right py-3 px-4 font-medium">{tPanel("colBookings")}</th>
                <th className="text-right py-3 px-4 font-medium">{tPanel("colPackages")}</th>
                <th className="text-right py-3 px-4 font-medium">{tPanel("colStage")}</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((p) => (
                <tr key={p.id} className="border-b border-border/50 last:border-0 cursor-pointer hover:bg-muted/5" onClick={() => router.push(`/admin/patients/${p.id}`)}>
                  <td className="py-3 px-4 font-medium text-primary underline">{p.fullName}</td>
                  <td className="py-3 px-4 text-muted-foreground">{p.email}</td>
                  <td className="py-3 px-4 text-muted-foreground" dir="ltr">{p.phone || "—"}</td>
                  <td className="py-3 px-4 text-muted-foreground">{new Date(p.createdAt).toLocaleDateString(dateLocale)}</td>
                  <td className="py-3 px-4 tabular-nums text-black">{p.bookings}</td>
                  <td className="py-3 px-4 tabular-nums text-black">{p.packages}</td>
                  <td className="py-3 px-4">
                    <span className={cn("rounded-full px-2.5 py-0.5 text-[12px]", STAGE_STYLE[p.stage])}>
                      {tPanel(`stage.${p.stage}`)}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Admin requirements 2026-09 — create a user manually */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-[480px]">
          <DialogHeader>
            <DialogTitle>{tPanel("createUser")}</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-4">
            <FormField label={tPanel("fullName")} htmlFor="newPatientName" required>
              <Input id="newPatientName" value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} />
            </FormField>
            <FormField label={tPanel("email")} htmlFor="newPatientEmail" required>
              <Input id="newPatientEmail" type="email" dir="ltr" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </FormField>
            <FormField label={tPanel("phone")} htmlFor="newPatientPhone">
              <Input id="newPatientPhone" type="tel" dir="ltr" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            </FormField>
            <FormField label={tPanel("passwordOptional")} htmlFor="newPatientPassword">
              <Input id="newPatientPassword" type="text" dir="ltr" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
            </FormField>
            <p className="text-[13px] text-muted-foreground">{tPanel("passwordHint")}</p>
            <div className="flex gap-3">
              <Button disabled={isCreating || !form.fullName.trim() || !form.email.trim()} onClick={() => create()}>
                {isCreating ? <Spinner size="sm" className="border-white/30 border-t-white" /> : tPanel("create")}
              </Button>
              <Button variant="secondary" className="bg-[#f4f7f7]" onClick={() => setCreateOpen(false)}>
                {tc("cancel")}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
