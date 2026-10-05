"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { EmployeeRow } from "@/app/(business)/business/dashboard/employees/actions";

/**
 * Employee selection list — B2B note #40 (retainer) and #55 (gift wizard).
 *
 * Search, department and "choose all" combine with AND logic: "choose all"
 * selects what is *currently visible*, not the whole roster.
 */
export function EmployeePicker({
  employees,
  selected,
  onChange,
  emptyLabel,
}: {
  employees: EmployeeRow[];
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
  emptyLabel?: string;
}) {
  // Resolved here rather than as a parameter default — a default can't call a hook.
  const t = useTranslations("business.employees.picker");
  const emptyText = emptyLabel ?? t("emptyRoster");
  const [search, setSearch] = useState("");
  const [department, setDepartment] = useState("");

  const departments = useMemo(
    () =>
      [...new Set(employees.map((e) => e.department).filter(Boolean))].sort() as string[],
    [employees]
  );

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return employees.filter((e) => {
      if (department && e.department !== department) return false;
      if (!q) return true;
      return (
        e.fullName.toLowerCase().includes(q) || e.email.toLowerCase().includes(q)
      );
    });
  }, [employees, search, department]);

  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChange(next);
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-3">
        <div className="relative min-w-[200px] flex-1">
          {/* Icon at the reading start (the visual right in Hebrew), and the
              input padded on that same side */}
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("searchPlaceholder")}
            className="ps-9"
          />
        </div>
        <select
          value={department}
          onChange={(e) => setDepartment(e.target.value)}
          className="h-12 min-w-[160px] rounded-[10px] border border-border-input bg-white px-3 text-[15px]"
          aria-label={t("departmentAria")}
        >
          <option value="">{t("allDepartments")}</option>
          {departments.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
      </div>

      <div className="flex items-center gap-4 text-[14px]">
        <button
          type="button"
          className="text-primary hover:underline"
          onClick={() => onChange(new Set([...selected, ...visible.map((e) => e.id)]))}
        >
          {t("selectAll")}
        </button>
        <button
          type="button"
          className="text-muted-foreground hover:underline"
          onClick={() => onChange(new Set())}
        >
          {t("clear")}
        </button>
      </div>

      <div className="max-h-[280px] overflow-auto rounded-[10px] border border-border-input">
        {visible.length === 0 ? (
          <p className="p-4 text-[14px] text-muted-foreground">{emptyText}</p>
        ) : (
          visible.map((e) => (
            <label
              key={e.id}
              className={cn(
                "flex cursor-pointer items-center gap-3 border-b border-border px-3 py-2.5 last:border-0",
                selected.has(e.id) && "bg-[#f4f7f7]"
              )}
            >
              <input
                type="checkbox"
                checked={selected.has(e.id)}
                onChange={() => toggle(e.id)}
                className="size-4 shrink-0 accent-primary"
              />
              <span className="min-w-0 flex-1 truncate text-[14px] text-foreground">
                {e.fullName}
              </span>
              <span className="hidden min-w-0 flex-1 truncate text-[13px] text-muted-foreground sm:block">
                {e.email}
              </span>
              <span className="shrink-0 text-[13px] text-muted-foreground">
                {e.department ?? "—"}
              </span>
            </label>
          ))
        )}
      </div>

      {/* #40 / #57 — selection banner, hidden when nothing is picked */}
      {selected.size > 0 && (
        <p className="rounded-[10px] bg-accent/20 px-3 py-2 text-[14px] text-foreground">
          {t("selectedCount", { count: selected.size })}
        </p>
      )}
    </div>
  );
}
