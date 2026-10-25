"use client";

import { useState, useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { ChevronLeft, ChevronRight, Plus, Trash2, CalendarOff, Clock, Repeat, CalendarDays } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { MinorBookingDetails } from "@/components/shared/minor-booking-details";
import { GoogleCalendarCard } from "./google-calendar-card";
import { toast } from "sonner";
import { PAGE_BODY_Y, PAGE_CONTAINER } from "@/components/shared/page-container";
import {
  fetchAvailability,
  fetchBookingsForRange,
  fetchUpcomingBookingsForPractitioner,
  saveAvailabilitySlot,
  deleteAvailabilitySlot,
  addBlockedDate,
  removeBlockedDate,
  saveDateAvailabilitySlot,
  deleteDateAvailabilitySlot,
  type AvailabilityData,
  type BookingForCalendar,
  type DateAvailabilitySlot,
} from "./actions";

const AVAILABILITY_KEY = ["practitioner-availability"] as const;

/** Rows shown before the server has answered — not yet deletable. */
const OPTIMISTIC_PREFIX = "optimistic-";

/** Date-specific rows in the order the list shows them: by date, then start. */
function sortDateSlots(rows: DateAvailabilitySlot[]): DateAvailabilitySlot[] {
  return [...rows].sort((a, b) =>
    a.date === b.date ? a.startTime.localeCompare(b.startTime) : a.date.localeCompare(b.date)
  );
}

/** "YYYY-MM-DD" as a local Date — `new Date(iso)` would parse it as UTC. */
function parseIsoDate(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/**
 * Today through Saturday — the "this week" shortcuts. Client notes
 * 2026-10-25 ask for days marked "specifically for the current week".
 */
function restOfThisWeek(): Date[] {
  const today = new Date();
  return Array.from({ length: WEEKDAY_COUNT - today.getDay() }, (_, i) => {
    const d = new Date(today);
    d.setDate(today.getDate() + i);
    return d;
  });
}

const WEEKDAY_COUNT = 7;
const HOURS = Array.from({ length: 13 }, (_, i) => i + 8); // 8:00 - 20:00
const HOUR_HEIGHT = 80; // px per hour row in daily view
const TIME_OPTIONS: string[] = [];
for (let h = 8; h <= 21; h++) {
  TIME_OPTIONS.push(`${h.toString().padStart(2, "0")}:00`);
  TIME_OPTIONS.push(`${h.toString().padStart(2, "0")}:30`);
}

/** BCP-47 tag for the active UI language — every date on this page uses it. */
function dateLocale(locale: string) {
  return locale === "he" ? "he-IL" : "en-GB";
}

/**
 * Sunday-first weekday names in the active language, so the calendar never
 * shows Hebrew day names to an English reader. 2023-01-01 was a Sunday.
 */
function weekdayNames(locale: string, style: "long" | "short" | "narrow"): string[] {
  const formatter = new Intl.DateTimeFormat(dateLocale(locale), {
    weekday: style,
    timeZone: "UTC",
  });
  return Array.from({ length: WEEKDAY_COUNT }, (_, i) =>
    formatter.format(new Date(Date.UTC(2023, 0, 1 + i)))
  );
}

function getWeekDates(offset: number): Date[] {
  const today = new Date();
  const day = today.getDay();
  const start = new Date(today);
  start.setDate(start.getDate() - day + offset * 7);
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    return d;
  });
}

/** The calendar day as the viewer sees it. toISOString() would shift to UTC
 * and give the previous day east of UTC. */
function formatDate(d: Date) {
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${month}-${day}`;
}

// Mini month grid: array of 7n cells, nulls for leading/trailing pad.
function buildMonthGrid(cursor: Date): (Date | null)[] {
  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const startOffset = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: (Date | null)[] = [];
  for (let i = 0; i < startOffset; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(new Date(year, month, d));
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

function formatLongDate(d: Date, locale: string): string {
  return d.toLocaleDateString(dateLocale(locale), {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
}

/** HH:MM plus a number of minutes — where a session ends. */
function addMinutes(hhmm: string, minutes: number): string {
  const [h, m] = hhmm.split(":").map(Number);
  const total = h * 60 + (m || 0) + minutes;
  const hh = Math.floor(total / 60) % 24;
  const mm = total % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

/** "16:00 – 16:55": the session's real span (Terms §4 length), not a fixed hour. */
function timeRange(booking: BookingForCalendar): string {
  return `${booking.scheduledTime} – ${addMinutes(booking.scheduledTime, booking.durationMinutes)}`;
}

function formatShortDate(iso: string, locale: string): string {
  const d = new Date(iso);
  const weekday = d.toLocaleDateString(dateLocale(locale), { weekday: "long" });
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yy = String(d.getFullYear()).slice(-2);
  return `${weekday}, ${dd}/${mm}/${yy}`;
}

function UpcomingCard({ booking }: { booking: BookingForCalendar }) {
  const t = useTranslations("practitioner.calendar");
  const locale = useLocale();
  const initial = booking.patientName.slice(0, 1);
  return (
    <div className="w-full rounded-[12px] border border-border-input bg-white p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="flex flex-col gap-1 min-w-0">
          <p className="text-[18px] font-bold text-black truncate">{booking.domainName}</p>
          <p className="text-[14px] text-[#9F9F9F]">
            {formatShortDate(booking.scheduledDate, locale)}
          </p>
        </div>
      </div>
      <div className="mt-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="size-[18px] rounded-full bg-primary/10 text-primary flex items-center justify-center text-[10px] font-medium shrink-0">
            {initial}
          </div>
          <span className="text-[13px] text-[#666] shrink-0">{t("patientNameLabel")}</span>
          <span className="text-[13px] text-black truncate">{booking.patientName}</span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <div className="size-[20px] rounded-full bg-[#F6F6F6] flex items-center justify-center">
            <Clock className="size-3 text-muted-foreground" aria-hidden />
          </div>
          <span className="text-[13px] text-[#13D464]" dir="ltr">{timeRange(booking)}</span>
        </div>
      </div>
      {/* Terms §4 — booked by a parent/guardian for a minor */}
      {booking.minor && <MinorBookingDetails minor={booking.minor} className="mt-2" />}
    </div>
  );
}

export default function AvailabilityPage() {
  const t = useTranslations("practitioner.calendar");
  const tAria = useTranslations("sitePlus.ariaLabels");
  const tOptions = useTranslations("bookingOptions");
  const tDates = useTranslations("practitioner.calendar.specificDates");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [weekOffset, setWeekOffset] = useState(0);
  const [activeTab, setActiveTab] = useState<"daily" | "calendar" | "manage">("daily");

  // Add slot form. Client notes 2026-10-25: hours repeat every week, or apply
  // to one date only — the therapist's choice.
  const [repeatMode, setRepeatMode] = useState<"weekly" | "date">("weekly");
  const [newDate, setNewDate] = useState("");
  const [newWeekday, setNewWeekday] = useState(0);
  const [newStart, setNewStart] = useState("09:00");
  const [newEnd, setNewEnd] = useState("10:00");
  const [isSaving, setIsSaving] = useState(false);
  const [blockDate, setBlockDate] = useState("");

  // Daily view state
  const [selectedDate, setSelectedDate] = useState<Date>(() => new Date());
  const [miniMonthCursor, setMiniMonthCursor] = useState<Date>(() => new Date());

  const todayIso = formatDate(new Date());
  const selectedIso = formatDate(selectedDate);

  const { data: availability, isLoading, isError, refetch } = useQuery({
    queryKey: AVAILABILITY_KEY,
    queryFn: fetchAvailability,
  });

  const slots = useMemo(() => availability?.slots ?? [], [availability]);
  const blocks = useMemo(() => availability?.blocks ?? [], [availability]);
  const dateSlots = useMemo(() => availability?.dateSlots ?? [], [availability]);
  // False until the date-availability migration has run: weekly hours only.
  const dateSlotsSupported = availability?.dateSlotsSupported ?? false;

  const weekDates = useMemo(() => getWeekDates(weekOffset), [weekOffset]);
  const thisWeekDates = useMemo(() => restOfThisWeek(), []);
  const blockedSet = useMemo(() => new Set(blocks.map((b) => b.blockedDate)), [blocks]);
  const dateSlotsByDate = useMemo(() => {
    const map = new Map<string, DateAvailabilitySlot[]>();
    for (const slot of dateSlots) {
      const list = map.get(slot.date) ?? [];
      list.push(slot);
      map.set(slot.date, list);
    }
    return map;
  }, [dateSlots]);
  const monthGrid = useMemo(() => buildMonthGrid(miniMonthCursor), [miniMonthCursor]);
  const dayNames = useMemo(() => weekdayNames(locale, "long"), [locale]);
  const dayNamesShort = useMemo(() => weekdayNames(locale, "short"), [locale]);
  const dayLetters = useMemo(() => weekdayNames(locale, "narrow"), [locale]);

  // Daily view: fetch bookings for the selected date when this tab is active.
  const { data: dayBookings = [], isLoading: isLoadingDayBookings } = useQuery({
    queryKey: ["availability-day-bookings", selectedIso],
    queryFn: () => fetchBookingsForRange(selectedIso, selectedIso),
    enabled: activeTab === "daily",
  });

  // Daily view: fetch the 3 next upcoming bookings when the tab opens.
  const { data: upcomingBookings = [] } = useQuery<BookingForCalendar[]>({
    queryKey: ["availability-upcoming-bookings"],
    queryFn: () => fetchUpcomingBookingsForPractitioner(3),
    enabled: activeTab === "daily",
  });

  /** Apply a change to the cached date-specific rows only. */
  const updateDateSlots = (fn: (rows: DateAvailabilitySlot[]) => DateAvailabilitySlot[]) =>
    queryClient.setQueryData<AvailabilityData>(AVAILABILITY_KEY, (old) =>
      old ? { ...old, dateSlots: fn(old.dateSlots) } : old
    );

  // Optimistic: the row shows at once, then takes the server's id. Rollback
  // removes just that row, so it can't undo another change made meanwhile.
  const addDateSlot = useMutation({
    mutationFn: async (row: DateAvailabilitySlot) => {
      const result = await saveDateAvailabilitySlot(row.date, row.startTime, row.endTime);
      if (!result.success || !result.id) throw new Error(result.error);
      return result.id;
    },
    onMutate: async (row) => {
      await queryClient.cancelQueries({ queryKey: AVAILABILITY_KEY });
      updateDateSlots((rows) => sortDateSlots([...rows, row]));
    },
    onError: (error, row) => {
      updateDateSlots((rows) => rows.filter((r) => r.id !== row.id));
      toast.error(error.message);
    },
    onSuccess: (id, row) => {
      updateDateSlots((rows) => rows.map((r) => (r.id === row.id ? { ...r, id } : r)));
      toast.success(tDates("added"));
    },
  });

  const removeDateSlot = useMutation({
    mutationFn: async (row: DateAvailabilitySlot) => {
      const result = await deleteDateAvailabilitySlot(row.id);
      if (!result.success) throw new Error(result.error);
    },
    onMutate: async (row) => {
      await queryClient.cancelQueries({ queryKey: AVAILABILITY_KEY });
      updateDateSlots((rows) => rows.filter((r) => r.id !== row.id));
    },
    onError: (error, row) => {
      updateDateSlots((rows) => sortDateSlots([...rows, row]));
      toast.error(error.message);
    },
    onSuccess: () => toast.success(tDates("removed")),
  });

  const handleAddSlot = async () => {
    if (newStart >= newEnd) { toast.error(t("endAfterStart")); return; }
    if (repeatMode === "date") {
      if (!newDate) { toast.error(tDates("chooseDate")); return; }
      addDateSlot.mutate({
        id: `${OPTIMISTIC_PREFIX}${Date.now()}`,
        date: newDate,
        startTime: newStart,
        endTime: newEnd,
      });
      return;
    }
    setIsSaving(true);
    const result = await saveAvailabilitySlot(newWeekday, newStart, newEnd);
    if (result.success) {
      toast.success(t("slotAdded"));
      void refetch();
    } else { toast.error(result.error); }
    setIsSaving(false);
  };

  const handleDeleteSlot = async (slotId: string) => {
    const result = await deleteAvailabilitySlot(slotId);
    if (result.success) { toast.success(t("slotRemoved")); void refetch(); }
    else toast.error(result.error);
  };

  const handleAddBlock = async () => {
    if (!blockDate) return;
    const result = await addBlockedDate(blockDate);
    if (result.success) { toast.success(t("dateBlocked")); setBlockDate(""); void refetch(); }
    else toast.error(result.error);
  };

  const handleRemoveBlock = async (blockId: string) => {
    const result = await removeBlockedDate(blockId);
    if (result.success) { toast.success(t("blockRemoved")); void refetch(); }
    else toast.error(result.error);
  };

  if (isLoading) return <div className="flex min-h-[60vh] items-center justify-center"><Spinner /></div>;
  if (isError || !availability) {
    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3">
        <p className="text-[15px] text-muted-foreground">{t("loadError")}</p>
        <Button onClick={() => void refetch()} variant="secondary" className="bg-[#f4f7f7]">{t("retry")}</Button>
      </div>
    );
  }

  const slotsByDay = Array.from({ length: WEEKDAY_COUNT }, (_, i) =>
    slots.filter((s) => s.weekday === i)
  );

  return (
    <div className={`${PAGE_CONTAINER} ${PAGE_BODY_Y}`}>
      {/* #35 — the mockup puts "sync my Google calendar" on the title row,
          above the tabs, so it is reachable from every tab rather than only
          from "manage". Title first in DOM = visual right in RTL. */}
      <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <h1 className="text-[28px] md:text-[36px] font-bold text-black mb-2">{t("title")}</h1>
          <p className="text-[16px] text-muted-foreground">{t("subtitle")}</p>
        </div>
        <div className="w-full lg:max-w-[420px]">
          <GoogleCalendarCard />
        </div>
      </div>

      {/* Tabs */}
      <div className="flex rounded-[10px] bg-white p-[6px] mb-6 w-full max-w-[600px]">
        <button type="button" aria-pressed={activeTab === "daily"} onClick={() => setActiveTab("daily")} className={`flex-1 min-w-0 px-1 py-2.5 rounded-[8px] text-[14px] leading-tight sm:text-[16px] transition-colors ${activeTab === "daily" ? "bg-accent font-normal text-black" : "font-light text-black"}`}>
          {t("tabDaily")}
        </button>
        <button type="button" aria-pressed={activeTab === "calendar"} onClick={() => setActiveTab("calendar")} className={`flex-1 min-w-0 px-1 py-2.5 rounded-[8px] text-[14px] leading-tight sm:text-[16px] transition-colors ${activeTab === "calendar" ? "bg-accent font-normal text-black" : "font-light text-black"}`}>
          {t("tabCalendar")}
        </button>
        <button type="button" aria-pressed={activeTab === "manage"} onClick={() => setActiveTab("manage")} className={`flex-1 min-w-0 px-1 py-2.5 rounded-[8px] text-[14px] leading-tight sm:text-[16px] transition-colors ${activeTab === "manage" ? "bg-accent font-normal text-black" : "font-light text-black"}`}>
          {t("tabManage")}
        </button>
      </div>

      {/* ═══ DAILY VIEW (Screen 29 minimal) ═══ */}
      {activeTab === "daily" && (
        <div className="flex flex-col lg:flex-row gap-6">
          {/* Sidebar — first in DOM = visual RIGHT in RTL */}
          <div className="w-full lg:w-[375px] shrink-0 flex flex-col gap-6">
            {/* Mini month calendar */}
            <div className="rounded-[10px] border border-border-input bg-white p-4">
              <div className="flex items-center justify-between mb-3">
                <button
                  type="button"
                  onClick={() =>
                    setMiniMonthCursor((d) => {
                      const n = new Date(d);
                      n.setMonth(d.getMonth() - 1);
                      return n;
                    })
                  }
                  className="p-1 rounded hover:bg-muted/20"
                  aria-label={t("prevMonth")}
                >
                  <ChevronRight className="size-5" aria-hidden />
                </button>
                <span className="text-[16px] font-medium text-black">
                  {miniMonthCursor.toLocaleDateString(dateLocale(locale), {
                    month: "long",
                    year: "numeric",
                  })}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setMiniMonthCursor((d) => {
                      const n = new Date(d);
                      n.setMonth(d.getMonth() + 1);
                      return n;
                    })
                  }
                  className="p-1 rounded hover:bg-muted/20"
                  aria-label={t("nextMonth")}
                >
                  <ChevronLeft className="size-5" aria-hidden />
                </button>
              </div>

              <div className="grid grid-cols-7 gap-1 mb-2">
                {dayLetters.map((letter, i) => (
                  <div key={i} className="text-center text-[12px] text-muted-foreground py-1">
                    {letter}
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-7 gap-1">
                {monthGrid.map((day, i) => {
                  if (!day) return <div key={i} className="h-9" />;
                  const iso = formatDate(day);
                  const isSelected = iso === selectedIso;
                  const isToday = iso === todayIso;
                  return (
                    <button
                      key={i}
                      type="button"
                      onClick={() => setSelectedDate(day)}
                      // The visible label is only the day number.
                      aria-label={formatLongDate(day, locale)}
                      aria-pressed={isSelected}
                      aria-current={isToday ? "date" : undefined}
                      className={`h-9 rounded-full text-[14px] flex items-center justify-center transition-colors ${
                        isSelected
                          ? "bg-[#CCFFE1] border border-[#13D464] text-[#13D464] font-medium"
                          : isToday
                            ? "border border-border-input text-black"
                            : "text-black hover:bg-muted/20"
                      }`}
                    >
                      {day.getDate()}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Upcoming treatments */}
            <div>
              <h3 className="text-[20px] md:text-[24px] font-medium text-black mb-4">
                {t("upcomingTreatments")}
              </h3>
              {upcomingBookings.length === 0 ? (
                <p className="text-[14px] text-muted-foreground">{t("noUpcomingTreatments")}</p>
              ) : (
                <div className="flex flex-col gap-4">
                  {upcomingBookings.map((b) => (
                    <UpcomingCard key={b.id} booking={b} />
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Main — day schedule (visual LEFT in RTL = last in DOM) */}
          <div className="flex-1 rounded-[10px] border border-border-input bg-white overflow-hidden">
            <div className="px-5 py-4 border-b border-border">
              <h2 className="text-[20px] md:text-[24px] font-medium text-black">
                {formatLongDate(selectedDate, locale)}
              </h2>
            </div>

            {isLoadingDayBookings ? (
              <div className="flex justify-center py-20"><Spinner /></div>
            ) : (
              <div className="relative" style={{ height: HOURS.length * HOUR_HEIGHT }}>
                {/* Hour rows (alternating row backgrounds, time labels) */}
                {HOURS.map((hour, i) => {
                  // Hebrew reads the 24-hour clock with a "morning/afternoon"
                  // word; English expects the 12-hour clock with AM/PM.
                  const displayHour = locale === "he" ? hour : ((hour + 11) % 12) + 1;
                  return (
                    <div
                      key={hour}
                      className={`absolute left-0 right-0 grid grid-cols-[100px_1fr] border-b border-border/40 ${
                        i % 2 === 0 ? "bg-white" : "bg-[#FAFAFA]"
                      }`}
                      style={{ top: i * HOUR_HEIGHT, height: HOUR_HEIGHT }}
                    >
                      <div className="px-3 py-2 text-[13px] text-[#9F9F9F] border-l border-border/40">
                        {displayHour}:00 {hour < 12 ? t("hourAm") : t("hourPm")}
                      </div>
                      <div />
                    </div>
                  );
                })}

                {/* Booking blocks overlaid by start time, as tall as the
                    session really is — Terms §4 lengths are snapshotted on the
                    booking (55 minutes unless Heali approved another). */}
                {dayBookings.map((b) => {
                  const [hh, mm] = b.scheduledTime.split(":").map(Number);
                  const startMin = (hh - 8) * 60 + (mm || 0);
                  if (startMin < 0 || startMin >= HOURS.length * 60) return null;
                  const top = (startMin / 60) * HOUR_HEIGHT;
                  const gridBottom = HOURS.length * HOUR_HEIGHT;
                  // A small gap under each block; a very short session keeps
                  // enough height for one line, and nothing runs off the grid.
                  const height = Math.min(
                    Math.max((b.durationMinutes / 60) * HOUR_HEIGHT - 4, 28),
                    gridBottom - top - 2
                  );
                  const compact = height < 64;
                  const isPending = b.status === "pending_practitioner_approval";
                  return (
                    <div
                      key={b.id}
                      className={`absolute overflow-hidden rounded-[8px] shadow-sm ${compact ? "px-3 py-1" : "p-3"} ${
                        isPending
                          ? "bg-[#F0E9FD] border border-[#AD80FF]"
                          : "bg-[#DCFCE7] border border-[#13D464]"
                      }`}
                      style={{
                        top,
                        height,
                        right: 108,
                        left: 8,
                      }}
                    >
                      <p className={`truncate text-[14px] font-medium ${isPending ? "text-[#AD80FF]" : "text-black"}`}>
                        {b.domainName}
                        {compact && (
                          <span className="font-normal"> • {b.patientName}</span>
                        )}
                      </p>
                      {!compact && (
                        <p className={`text-[12px] ${isPending ? "text-[#AD80FF]" : "text-[#13D464]"}`}>
                          <span dir="ltr">{timeRange(b)}</span> • {b.patientName}
                        </p>
                      )}
                      {/* Terms §4 — booked by a parent/guardian for a minor */}
                      {!compact && b.minor && (
                        <MinorBookingDetails minor={b.minor} className="mt-1" />
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ═══ CALENDAR VIEW (week grid — existing) ═══ */}
      {activeTab === "calendar" && (
        <div className="rounded-[16px] border border-border bg-white overflow-hidden">
          {/* Week navigation */}
          {/* Same arrangement as the mini calendar: "back" on the visual
              right pointing right, "forward" on the left pointing left. The
              two icon-only buttons had no accessible name. */}
          <div className="flex items-center justify-between gap-2 px-3 sm:px-4 py-3 border-b border-border">
            <button
              type="button"
              onClick={() => setWeekOffset((w) => w - 1)}
              aria-label={tOptions("previousWeek")}
              className="p-1 rounded hover:bg-muted/20 shrink-0"
            >
              <ChevronRight className="size-5" aria-hidden />
            </button>
            <span className="min-w-0 text-center text-[14px] sm:text-[16px] font-medium text-black">
              {weekDates[0].toLocaleDateString(dateLocale(locale), { day: "numeric", month: "long" })} — {weekDates[6].toLocaleDateString(dateLocale(locale), { day: "numeric", month: "long", year: "numeric" })}
            </span>
            <button
              type="button"
              onClick={() => setWeekOffset((w) => w + 1)}
              aria-label={tOptions("nextWeek")}
              className="p-1 rounded hover:bg-muted/20 shrink-0"
            >
              <ChevronLeft className="size-5" aria-hidden />
            </button>
          </div>

          {/* Day headers. Eight columns share ~290px on a 320px phone, so the
              time column narrows and day names drop to one letter there;
              minmax(0,1fr) stops a long label from widening its column. */}
          <div className="grid grid-cols-[40px_repeat(7,minmax(0,1fr))] sm:grid-cols-[60px_repeat(7,minmax(0,1fr))] border-b border-border">
            <div className="border-l border-border" />
            {weekDates.map((date, i) => {
              const isToday = formatDate(date) === formatDate(new Date());
              const isBlocked = blockedSet.has(formatDate(date));
              return (
                <div key={i} className={`min-w-0 text-center py-2 border-l border-border ${isToday ? "bg-accent/10" : ""} ${isBlocked ? "bg-red-50" : ""}`}>
                  <p className="text-[12px] text-muted-foreground">
                    <span className="sm:hidden">{dayLetters[date.getDay()]}</span>
                    <span className="hidden sm:inline">{dayNamesShort[date.getDay()]}</span>
                  </p>
                  <p className={`text-[16px] font-medium ${isToday ? "text-primary" : "text-black"}`}>{date.getDate()}</p>
                  {isBlocked && <p className="text-[10px] text-destructive">{t("blocked")}</p>}
                </div>
              );
            })}
          </div>

          {/* Hourly grid */}
          <div className="max-h-[600px] overflow-y-auto">
            {HOURS.map((hour) => (
              <div key={hour} className="grid grid-cols-[40px_repeat(7,minmax(0,1fr))] sm:grid-cols-[60px_repeat(7,minmax(0,1fr))] min-h-[48px] border-b border-border/50">
                <div className="flex items-start justify-center pt-1 text-[11px] sm:text-[12px] text-muted-foreground border-l border-border">
                  {hour.toString().padStart(2, "0")}:00
                </div>
                {weekDates.map((date, dayIdx) => {
                  const weekday = date.getDay();
                  // Weekly hours plus any opened for this date only (client
                  // notes 2026-10-25).
                  const daySlots = [
                    ...(slotsByDay[weekday] ?? []),
                    ...(dateSlotsByDate.get(formatDate(date)) ?? []),
                  ];
                  const hasSlot = daySlots.some((s) => {
                    const startH = parseInt(s.startTime.split(":")[0]);
                    const endH = parseInt(s.endTime.split(":")[0]);
                    return hour >= startH && hour < endH;
                  });
                  const isBlocked = blockedSet.has(formatDate(date));
                  return (
                    <div
                      key={dayIdx}
                      className={`min-w-0 overflow-hidden border-l border-border/50 ${
                        isBlocked ? "bg-red-50/50" : hasSlot ? "bg-accent/15" : ""
                      }`}
                    >
                      {hasSlot && !isBlocked && (
                        <div className="h-full flex items-center justify-center">
                          <div className="w-[90%] h-[80%] rounded-[4px] bg-accent/30 flex items-center justify-center text-[11px] text-primary">
                            {/* No room for the word in a ~35px phone column;
                                the colour carries it and readers still hear it. */}
                            <span className="sr-only sm:not-sr-only">{t("available")}</span>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ═══ MANAGE VIEW (existing) ═══ */}
      {activeTab === "manage" && (
        <>
          {/* Add slot form */}
          <div className="rounded-[16px] border border-border bg-white p-4 sm:p-5 mb-6">
            <h2 className="text-[18px] font-semibold text-black mb-4">{t("addHoursTitle")}</h2>

            {/* Client notes 2026-10-25 — every week, or one date only. Hidden
                until the date-availability migration has run, leaving the
                weekly form exactly as it was. "Every week" first = visual
                right in RTL. */}
            {dateSlotsSupported && (
              <div
                role="radiogroup"
                aria-label={tDates("repeatLabel")}
                className="mb-4 flex w-full rounded-[10px] bg-[#f4f7f7] p-1 sm:max-w-[420px]"
              >
                {(["weekly", "date"] as const).map((mode) => {
                  const Icon = mode === "weekly" ? Repeat : CalendarDays;
                  const selected = repeatMode === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => setRepeatMode(mode)}
                      className={`flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-[8px] px-2 py-2 text-[14px] leading-tight transition-colors ${
                        selected ? "bg-white font-medium text-black shadow-sm" : "font-light text-black"
                      }`}
                    >
                      <Icon className="size-4 shrink-0" aria-hidden />
                      <span className="min-w-0">{mode === "weekly" ? tDates("recurring") : tDates("specificDate")}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Phones: day/date across the full width, the two times side by
                side, the button full width. From sm up, one row. */}
            <div className="grid grid-cols-2 gap-3 sm:flex sm:items-end">
              {repeatMode === "date" && dateSlotsSupported ? (
                <div className="col-span-2 flex min-w-0 flex-col gap-1 sm:flex-1">
                  <label htmlFor="availability-specific-date" className="text-[14px] text-muted-foreground">
                    {tDates("dateLabel")}
                  </label>
                  <input
                    id="availability-specific-date"
                    type="date"
                    value={newDate}
                    min={todayIso}
                    onChange={(e) => setNewDate(e.target.value)}
                    className="h-[44px] w-full min-w-0 rounded-[10px] border border-border-input bg-white px-3 text-[14px]"
                  />
                </div>
              ) : (
                <div className="col-span-2 flex min-w-0 flex-col gap-1 sm:flex-1">
                  <label htmlFor="availability-weekday" className="text-[14px] text-muted-foreground">{t("dayLabel")}</label>
                  <select id="availability-weekday" value={newWeekday} onChange={(e) => setNewWeekday(Number(e.target.value))} className="h-[44px] w-full min-w-0 rounded-[10px] border border-border-input bg-white px-3 text-[14px]">
                    {dayNames.map((name, i) => <option key={i} value={i}>{name}</option>)}
                  </select>
                </div>
              )}
              <div className="flex min-w-0 flex-col gap-1">
                <label htmlFor="availability-start" className="text-[14px] text-muted-foreground">{t("fromHour")}</label>
                <select id="availability-start" value={newStart} onChange={(e) => setNewStart(e.target.value)} className="h-[44px] w-full min-w-0 rounded-[10px] border border-border-input bg-white px-3 text-[14px]">
                  {TIME_OPTIONS.map((time) => <option key={time} value={time}>{time}</option>)}
                </select>
              </div>
              <div className="flex min-w-0 flex-col gap-1">
                <label htmlFor="availability-end" className="text-[14px] text-muted-foreground">{t("toHour")}</label>
                <select id="availability-end" value={newEnd} onChange={(e) => setNewEnd(e.target.value)} className="h-[44px] w-full min-w-0 rounded-[10px] border border-border-input bg-white px-3 text-[14px]">
                  {TIME_OPTIONS.map((time) => <option key={time} value={time}>{time}</option>)}
                </select>
              </div>
              <Button
                onClick={handleAddSlot}
                disabled={isSaving || addDateSlot.isPending}
                className="col-span-2 h-[44px] w-full bg-accent text-black sm:w-auto"
              >
                {isSaving || addDateSlot.isPending ? <Spinner size="sm" /> : <><Plus className="size-4 me-1" /> {t("add")}</>}
              </Button>
            </div>

            {/* "This week" shortcuts — the client's "specifically for the
                current week". Any later date goes through the picker. */}
            {repeatMode === "date" && dateSlotsSupported && (
              <div className="mt-4">
                <p className="mb-2 text-[14px] text-muted-foreground">{tDates("thisWeek")}</p>
                <div className="flex flex-wrap gap-2">
                  {thisWeekDates.map((d) => {
                    const iso = formatDate(d);
                    const selected = iso === newDate;
                    return (
                      <button
                        key={iso}
                        type="button"
                        aria-pressed={selected}
                        aria-label={formatLongDate(d, locale)}
                        onClick={() => setNewDate(iso)}
                        className={`min-w-[52px] rounded-[8px] border px-2.5 py-1.5 text-[13px] transition-colors ${
                          selected
                            ? "border-[#13D464] bg-[#CCFFE1] font-medium text-black"
                            : "border-border-input bg-white text-black hover:bg-muted"
                        }`}
                      >
                        {dayNamesShort[d.getDay()]} {d.getDate()}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Weekly schedule */}
          <div className="rounded-[16px] border border-border bg-white p-4 sm:p-5 mb-6">
            <h2 className="text-[18px] font-semibold text-black mb-4">{t("weeklySchedule")}</h2>
            <div className="flex flex-col gap-4">
              {dayNames.map((dayName, dayIndex) => (
                <div key={dayIndex} className="flex flex-col sm:flex-row gap-2 sm:items-center">
                  <span className="text-[16px] font-medium text-black w-[80px] shrink-0">{dayName}</span>
                  <div className="flex flex-wrap gap-2 flex-1">
                    {slotsByDay[dayIndex].length === 0 ? (
                      <span className="text-[14px] text-muted-foreground">{t("noAvailabilitySet")}</span>
                    ) : (
                      slotsByDay[dayIndex].map((slot) => (
                        <div key={slot.id} className="flex items-center gap-2 rounded-[8px] bg-[#e0ffed] border border-[#13d464] px-3 py-1.5">
                          <span className="text-[14px] text-black">{slot.startTime} — {slot.endTime}</span>
                          <button
                            type="button"
                            onClick={() => handleDeleteSlot(slot.id)}
                            aria-label={tAria("deleteSlot", { day: dayName, start: slot.startTime, end: slot.endTime })}
                            className="text-destructive hover:text-destructive/80"
                          >
                            <Trash2 className="size-3.5" aria-hidden />
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Specific dates — client notes 2026-10-25. Upcoming only (the
              server drops past dates); a blocked date keeps its rows but they
              offer nothing while the block stands, so say so. */}
          {dateSlotsSupported && (
            <div className="rounded-[16px] border border-border bg-white p-4 sm:p-5 mb-6">
              <h2 className="text-[18px] font-semibold text-black mb-1">{tDates("listTitle")}</h2>
              <p className="mb-4 text-[14px] text-muted-foreground">{tDates("listHint")}</p>
              {dateSlotsByDate.size === 0 ? (
                <span className="text-[14px] text-muted-foreground">{tDates("empty")}</span>
              ) : (
                <div className="flex flex-col gap-4">
                  {[...dateSlotsByDate.entries()].map(([iso, rows]) => {
                    const label = formatLongDate(parseIsoDate(iso), locale);
                    const isBlocked = blockedSet.has(iso);
                    return (
                      <div key={iso} className="flex flex-col gap-2 sm:flex-row sm:items-center">
                        <div className="flex min-w-0 flex-col sm:w-[180px] sm:shrink-0">
                          <span className="text-[16px] font-medium text-black">{label}</span>
                          {isBlocked && (
                            <span className="text-[12px] text-destructive">{tDates("blockedNote")}</span>
                          )}
                        </div>
                        <div className="flex min-w-0 flex-1 flex-wrap gap-2">
                          {rows.map((slot) => {
                            const pending = slot.id.startsWith(OPTIMISTIC_PREFIX);
                            return (
                              <div
                                key={slot.id}
                                className={`flex items-center gap-2 rounded-[8px] border px-3 py-1.5 ${
                                  isBlocked
                                    ? "border-border-input bg-muted"
                                    : "border-[#13d464] bg-[#e0ffed]"
                                } ${pending ? "opacity-60" : ""}`}
                              >
                                <span className="text-[14px] text-black" dir="ltr">{slot.startTime} — {slot.endTime}</span>
                                <button
                                  type="button"
                                  // Not deletable until the server has given it a real id.
                                  disabled={pending}
                                  onClick={() => removeDateSlot.mutate(slot)}
                                  aria-label={tDates("deleteAria", { date: label, start: slot.startTime, end: slot.endTime })}
                                  className="text-destructive hover:text-destructive/80 disabled:opacity-40"
                                >
                                  <Trash2 className="size-3.5" aria-hidden />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Block dates */}
          <div className="rounded-[16px] border border-border bg-white p-4 sm:p-5">
            <h2 className="text-[18px] font-semibold text-black mb-4">{t("blockDatesTitle")}</h2>
            <div className="flex gap-3 items-end mb-4">
              <div className="flex min-w-0 flex-col gap-1 flex-1">
                <label htmlFor="availability-block-date" className="text-[14px] text-muted-foreground">{t("dateToBlock")}</label>
                <input id="availability-block-date" type="date" value={blockDate} onChange={(e) => setBlockDate(e.target.value)} className="h-[44px] w-full min-w-0 rounded-[10px] border border-border-input bg-white px-3 text-[14px]" />
              </div>
              <Button onClick={handleAddBlock} className="h-[44px] shrink-0 bg-[#ffe0e2] text-destructive hover:bg-[#ffd0d3]">
                <CalendarOff className="size-4 me-1" /> {t("block")}
              </Button>
            </div>
            {blocks.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {blocks.map((block) => (
                  <div key={block.id} className="flex items-center gap-2 rounded-[8px] bg-[#ffe0e2] border border-destructive/30 px-3 py-1.5">
                    <span className="text-[14px] text-destructive">{block.blockedDate}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveBlock(block.id)}
                      aria-label={tAria("unblockDate", { date: block.blockedDate })}
                      className="text-destructive hover:text-destructive/80"
                    >
                      <Trash2 className="size-3.5" aria-hidden />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
