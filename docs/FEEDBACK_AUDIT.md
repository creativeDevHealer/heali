# Feedback Audit — every note claimed against code

Audit of the three dev-note PDFs in [`feedback/`](../feedback) against the codebase.
~272 numbered notes. Each is given a verdict and, where implemented, a file to look at.

**Date:** 2026-08-21 · **Branch:** `main`

## Legend

| Mark | Meaning |
|---|---|
| ✅ | Verified — I opened the code and confirmed the behaviour the note describes |
| 🟡 | Present — implementation exists and looks right, but I confirmed existence, not behaviour |
| ⛔ | **Missing** — no implementation found |
| 🔑 | Code complete, inert until a credential/content item arrives |
| 📋 | The note itself is an open question, not a build item |

## How this was checked

Text extracted from all three PDFs and read in full; all 199 embedded screenshots
extracted at native resolution and reviewed. Each note was then probed against the
repo (grep/read), with the live Supabase project queried for data-dependent items.

**Limits, stated plainly:** this is a static audit. Nothing was exercised against a
running app, and 🟡 rows mean "the code is there", not "it works". Payments run
against a mock (`CARDCOM_ENABLED=false`), so no purchase path was end-to-end tested.

---

# The actionable part

## ✅ Closed since the audit

All four gaps below have been implemented. Kept here as the record of what was
found and what was done about it.

| # | Note | Resolution |
|---|---|---|
| 1 | **T54 / P21 / P28** — Recommended Therapist badge | `is_recommended` was read in four places and **written nowhere**, so the badge could never turn on. Added `setPractitionerRecommended` (`admin/practitioners/actions.ts`) plus a switch on the admin therapist page. The update is conditioned on the value actually changing, so a double-click cannot fire a second notification. Granting notifies the therapist (`recommended_badge_granted`); revoking is silent. Admin-initiated, no approvals queue, per the note. |
| 2 | **T32** — Ratings widget on My Clinic | Added `dashboard/ratings-widget.tsx`: the "4.8 · 23 reviews" line opening a modal of all reviews. Reads the existing `fetchMyReviews`, which already enforced the note's three rules (approved-only, anonymous, newest first). Renders nothing below one review, as the note specifies. |
| 3 | **B99** — Landing content editable without a deploy | **Partly a bad call in the original audit.** `landingCards` and `giftPackages` were already admin-editable through `/admin/b2b-settings` and consumed by the landing page — I missed it by grepping for "cms". What genuinely was not editable is the half the note names explicitly, "CTAs": the hero, section headings and button labels. Added a `landingCopy` override layer (12 slots) with an admin form; a blank slot falls through to `messages/*.json`, so clearing a field restores the shipped copy. |
| 4 | **P55 / P56** — Wallet second balance | The blocker was stated as "no patient-owned package table". **That was wrong** — `patient_packages` exists and six code paths use it. The wallet now shows a treatments balance beside the money one, each package's sessions left, and a separate ledger in sessions (purchase in, booking out, cancellation back). The two balances stay separate, per #55. |

## 🐞 Found while implementing the above

| What | Detail |
|---|---|
| **Cancelling a package-paid booking lost the session** | A package booking is recorded `payment_status: "paid"`, not `"charged"`, so `settleCanceledBooking` returned at the `wasCharged` guard and never gave the session back — silently, with no error. This is note **#51**'s "paid by package → session returns to package" and the "+1 treatment" row in **#56**. Fixed in `lib/payments/settle-cancellation.ts` so both the patient and admin cancel paths get it. |
| **Schema drift: two tables existed only in production** | `patient_packages` and `package_gifts` were created out-of-band — no Drizzle definition, no migration — while six code paths read and wrote them. A fresh environment built from `db/` would have come up without them and those paths would fail at runtime. Now defined in `db/schema/packages.ts` and recorded in `db/migrations/2026-08-patient-packages-drift.sql` (IF NOT EXISTS, so it is a no-op against the live DB). |
| **Both drifted tables were open to `anon`** | Having been created outside a migration, they carried Supabase's default `GRANT ALL` to `anon`/`authenticated` — including TRUNCATE, which RLS does not govern. Same hole as the tables added earlier in this work. Locked to service-role only. |

## 🔑 Built but inert — waiting on a credential

| Note | Blocked on | Behaviour today |
|---|---|---|
| P1, B3 | `NEXT_PUBLIC_WHATSAPP_NUMBER` | Floating WhatsApp button renders on **no** screen — the component returns `null` without a number ([floating-whatsapp.tsx:19-22](../components/shared/floating-whatsapp.tsx#L19-L22)) |
| P22, T7 | `GOOGLE_MAPS_API_KEY` | Address entry falls back to a static city list; "near my location" is a list, not a map |
| T35 | `GOOGLE_OAUTH_CLIENT_ID/SECRET` | Availability page reports calendar sync unavailable |
| T55 | `REMOVE_BG_API_KEY` | Photos stored exactly as uploaded |
| P45, B67 | `CARDCOM_ENABLED` | All payment paths use the mock |
| P60.1, B96 | Client content | Package catalogue is demo data (see below) |

## Data gaps (code is fine; the database isn't seeded to spec)

- **`treatment_packages` holds demo rows.** "Heali All" has now been seeded (#64), but the other four are
  placeholders — "חבילה זוגית / חבילת היכרות / חבילת פרימיום / חבילת ריפוי" where the spec names
  **לידה**, **מילואים**, **זוגיות**. Renaming them is an admin task, not a code change.
- **All 4 rows have empty `domain_ids`**, i.e. every package is Type 1 (unrestricted). So the
  **Type 2 restriction logic is entirely unexercised** — P60.1, P64.1, B75 and the new
  discovery package filter all take their trivial branch.
- **`organizations` is empty (0 rows)** — the whole B2B flow has never run against real data.

## 📋 Open in the notes themselves — need a decision, not code

| Note | Question |
|---|---|
| P31 | Decline-flow refund policy — marked "need to approve with Moshiko" |
| T67, T70 | Invoice content and format — "need to review and approve by Moshiko" |
| T82 | Dashboard builder: custom build / external BI / fixed charts (options A/B/C) |
| B38 | Does retainer cancellation take effect end-of-month or immediately? "TBD" |
| B64 | Gift credit amounts and session labels — "TBD, confirm with business" |

---

# Patient flow — `heali_patient_notes.pdf` (notes 1–70)

| # | Topic | Verdict | Evidence |
|---|---|---|---|
| 1 | Floating WhatsApp everywhere; remove Let's Talk page + Talk-to-Us section | 🔑 | `components/shared/floating-whatsapp.tsx`, mounted `app/layout.tsx:57`. No `/contact` route; no talk-to-us section in `_sections/`. Inert without the number |
| 2 | Heali Assistant sticky banner → two-path popup | ✅ | `components/shared/heali-assistant.tsx`, on every screen via root layout |
| 3 | Language toggle EN/עב, RTL↔LTR | ✅ | `components/shared/language-toggle.tsx`; direction from `i18n/request.ts:20` |
| 4 | Search bar is a real input with autocomplete | ✅ | `components/shared/hero-search.tsx:27-54` |
| 5 | Logo must not lead to /onboarding | ✅ | Per-role href — `components/patient/patient-header.tsx:66` → `/home` |
| 6 | Questionnaire moves out of onboarding | ✅ | `app/(patient)/questionnaire`, reached from the assistant |
| 7 | AI free-text first; if filled, skip closed questions | ✅ | `app/(patient)/questionnaire/assistant-flow.tsx` |
| 8 | 6 tracks, progress bar, back button, max 4 results, show-all link | ✅ | `match-actions.ts:45,133` caps at 4; results link → `/discovery?matched=1` |
| 9 | Login gate also triggers before payment | ✅ | `components/shared/purchase-auth-gate.tsx` |
| 10 | Password eye; remove "Login with Email"; keep Google | ✅ | `components/ui/password-input.tsx`; no `loginWithEmail` key remains |
| 11 | Patient/therapist chooser screen deleted | ✅ | `app/(public)/register/page.tsx` — redirect only, reason in the comment |
| 12 | New registration fields; drop Confirm Password | ✅ | `lib/validations/auth.ts:31-50` — isOver18, dateOfBirth, gender, city, phone; Google at `register/patient/page.tsx:258` |
| 13 | Delete /onboarding and photo-upload screens | ✅ | No patient onboarding route exists |
| 14 | Post-verification screen, two CTAs | ✅ | `app/(patient)/welcome/page.tsx` |
| 15 | Delete אישור פרטים | ✅ | Route absent |
| 16 | /discovery reachable from nav + questionnaire | ✅ | `app/(public)/discovery/page.tsx:28-36` |
| 17 | Dynamic page title by entry point | ✅ | `discovery/page.tsx:105` |
| 17.1 | Therapist without availability not hidden | ✅ | No availability predicate in the search query |
| 18 | Category filter dynamic from DB | ✅ | `discovery/actions.ts` → `fetchFilterOptions` |
| 18.1 | **Filter by package** | ✅ | Added this session — `discovery/actions.ts:134-155`, `discovery-filters.tsx:200` |
| 19 | Availability badge on card | ✅ | `practitioner-card.tsx:25-30,89` |
| 20 | First name only on card | ✅ | `firstNameOf` — `practitioner-card.tsx:38` |
| 21 | Recommended badge on card | ✅ | Renders at `practitioner-card.tsx:77`; set by the admin toggle (`setPractitionerRecommended`) |
| 22 | "Near my location" opens a map | 🔑 | `location-picker.tsx:26-29` — list fallback, map deferred on the Maps key |
| 23 | Remove the "+" button | ✅ | Gone; noted at `discovery-filters.tsx:90-92` |
| 24 | Single price slider, dynamic bounds | ✅ | `discovery-filters.tsx:261+`; bounds from real prices |
| 25 | First name only on profile | ✅ | `firstNameOf` used in `practitioners/[id]/page.tsx` |
| 26 | Articles section on profile, hidden if none | ✅ | `practitioners/[id]/actions.ts:243` |
| 27 | "Send message" button works | ✅ | `practitioners/[id]/page.tsx:346` |
| 28 | Recommended badge on profile | ✅ | Renders at `practitioners/[id]/page.tsx:100`; set by the admin toggle |
| 29 | Show all prices (single / package / per type) | ✅ | `offerings` — `practitioners/[id]/page.tsx:40,149` |
| 30 | Slot locking against concurrent booking | ✅ | Partial unique index `bookings_active_slot_unique` **verified in the live DB**, plus 23505 handling at `book/actions.ts:520` |
| 31 | "Confirms within 24h" + auto-approve | ✅ | `lib/inngest/functions.ts:121`. Decline-refund policy is 📋 |
| 32 | Duplicate-appointment warning | ✅ | `book/actions.ts:373-389` |
| 33 | Block past time slots | ✅ | `isPast` in `book/actions.ts` |
| 34 | Remove VAT from display | ✅ | No VAT breakdown in the booking summary |
| 35–39 | Package upsell in booking summary; custom session count | 🟡 | Package options present; tiers admin-configurable via `treatment_packages` |
| 40–44 | Registration/login gate before payment | ✅ | `purchase-auth-gate.tsx` — dynamic summary, full field set, routing |
| 45 | Payment methods + wallet partial payment | 🟡🔑 | Credit application in `book/actions.ts`; card rails mocked |
| 46–47 | Dynamic confirmation + Add-to-calendar | ✅ | `lib/utils/calendar-link.ts` |
| 48 | Personal area editable, add city/phone/gender | ✅ | `app/(patient)/patient-profile` |
| 49 | Address as Waze/Maps link | ✅ | In `app/(patient)/my-treatments` |
| 50 | "Change time" once, ≥24h ahead | 🟡 | Reschedule path present in my-treatments actions |
| 51 | Cancellation + refund routing + auto-hide <24h | ✅ | `my-treatments/actions.ts`; package-paid sessions now return to the package (`settle-cancellation.ts`) |
| 52 | "Pending approval" status + 24h auto-resolve | ✅ | Status handled; auto-approve job as #31 |
| 53 | Profile / send-message clicks work | ✅ | Links present in my-treatments |
| 54 | Wallet updates on cancellation | ✅ | Credit restore in my-treatments actions |
| 55 | **Two balances: ₪ and treatments** | ✅ | `wallet/actions.ts` returns `treatmentsBalance` + `packages`; both cards render in `wallet/page.tsx` |
| 56 | Transaction history rows | ✅ | Two ledgers: credits in ₪, and `packageLedger` in sessions (purchased / booked / returned) |
| 57 | My Wallet in nav for logged-in users | ✅ | `patient-header.tsx:30` |
| 58 | QR rating screen, no login, + rate-Heali step | ✅ | `app/(public)/survey/[bookingId]` |
| 59 | Thank-you screen | ✅ | Survey page |
| 60 | Packages page lists admin packages, clickable | ✅ | `app/(public)/packages/actions.ts` |
| 60.1 | Type 1 vs Type 2 package behaviour | 🟡 | Logic keyed on `domain_ids`; **untested — no Type 2 row exists in the catalogue** |
| 61 | Two CTAs per card (buy / gift) | ✅ | In `app/(public)/packages` |
| 62 | Buy flow, min 5 sessions | 🟡 | Purchase path present |
| 63 | Gift flow: recipient, delivery, schedule, message | ✅ | Recipient form + `app/(public)/gift/[token]` |
| 64 | Heali All always appears | ✅ | Row seeded in the catalogue — "כל הטיפולים / Heali All", 5 sessions at ₪250, unrestricted. Sessions and price taken from #62 and #37, not invented |
| 64.1 | Checkout validation for Type 2 | 🟡 | Same as 60.1 — unexercised |
| 65–66 | Notifications bell + panel | ✅ | `components/shared/notifications-bell.tsx` |
| 67 | My Messages icon | ✅ | `patient-header.tsx:37` |
| 68 | Saved therapists heart | ✅ | `patient-header.tsx:38` |
| 69 | Non-logged-in nav | ✅ | `public-header.tsx:14-21` |
| 70 | Logged-in nav (no "דף בית") | ✅ | `patient-header.tsx:24-32` — matches mockup P39b exactly |

---

# Therapist + Admin — `heali_therapist_notes.pdf` (notes 1–82)

| # | Topic | Verdict | Evidence |
|---|---|---|---|
| 1 | Bilingual site, therapist side too | ✅ | Same i18n stack as patient #3 |
| 2 | "Pending Approval" badge on pending content | ✅ | `components/shared/status-badge.tsx` — `pending_approval` variant |
| 3 | "Join / Login as Therapist" text-link in nav → gate | ✅ | `public-header.tsx` → `/for-therapists` |
| 4 | Therapist logo → My Clinic, not onboarding | ✅ | `practitioner-header.tsx:58` → `/dashboard` |
| 5 | Delete patient/therapist chooser | ✅ | Same as patient #11 |
| 6 | Gender: Male/Female only | ✅ | `register/practitioner/page.tsx` GENDER_OPTIONS; schema `auth.ts:73` |
| 7 | **Clinic address via Maps; city required, street optional** | ✅🔑 | Rebuilt this session — `components/shared/clinic-address-field.tsx`, `lib/maps/places.ts`; street optional at `auth.ts:58`. Falls back to city list without the key |
| 8 | Back button at every step | ✅ | Present across onboarding steps |
| 9 | "Resend code" actually sends | ✅ | `app/(public)/verify-email` |
| 10–11 | Step reorder; Specializations step removed | ✅ | `app/(practitioner)/practitioner-onboarding/_steps` |
| 12–15 | Two pricing models; package toggle at top | ✅ | `package_model_enabled`; `practitioner-onboarding/actions.ts` |
| 16–17 | Treatment-type + specialization chip inputs, custom → pending | ✅ | `components/practitioner/treatment-types-editor.tsx` |
| 18 | Price field + "cannot exceed clinic rate" warning | ✅ | treatment-types-editor |
| 19 | Certification upload per treatment type | ✅ | treatment-types-editor |
| 20 | 5 consecutive invoice slots | ✅ | `invoiceUrls` array, `db/schema/practitioners.ts:152` |
| 21–22 | Add another treatment type; Continue/Back | ✅ | treatment-types-editor |
| 23 | Everything above goes to admin for approval | ✅ | `status` default `pending` — `db/schema/practitioners.ts:156` |
| 24 | Separate Credentials step removed | ✅ | Route absent |
| 25 | Client Invoices step removed | ✅ | Route absent |
| 26 | No default language pre-selected | ✅ | onboarding languages step |
| 27 | Biography step moved | ✅ | Step order in `_steps` |
| 28 | Signed agreement emailed to therapist | ✅ | `lib/email/templates.ts` |
| 29 | Review & Submit shows profile summary | ✅ | `_steps` review step |
| 30 | Two CTAs on Submission Confirmed | ✅ | `practitioner-onboarding/pending/page.tsx` → `/profile`, `/availability` |
| 31 | Bookings visible in My Clinic | ✅ | `app/(practitioner)/dashboard/actions.ts` |
| 32 | Ratings widget + reviews modal on My Clinic | ✅ | `dashboard/ratings-widget.tsx` — summary line + modal, hidden below one review |
| 33 | 5 appointment statuses incl. Verified | ✅ | `deriveBookingStatus` — `dashboard/actions.ts:111`; `verified` variant in status-badge |
| 34 | Appointments visible to therapist | ✅ | Same source as #31 |
| 35 | **Google Calendar sync** | ✅🔑 | Built this session — `lib/google/calendar.ts`, `lib/google/sync.ts`, `lib/inngest/calendar.ts`, card on the availability page header per mockup T22a |
| 36 | Article upload works; goes to admin | ✅ | `app/(practitioner)/practitioner-articles/actions.ts` |
| 37 | Therapist notifications + RTL icon side | ✅ | `practitioner-header.tsx` NotificationsBell |
| 38 | Messages icon in nav | ✅ | `practitioner-header.tsx:67` |
| 39–46 | Business Details rebuilt to mirror registration | ✅ | `app/(practitioner)/profile` + treatment-types-editor |
| 47 | VAT status dropdown | ✅ | `app/(practitioner)/profile` |
| 48 | Personal QR — show / download | ✅ | `app/api/practitioner-qr/route.ts` |
| 49–50 | Save/Cancel; re-approval on edit | ✅ | Status resets to pending on change |
| 51 | About + Certification description editable | ✅ | Personal details page |
| 52 | Editing personal details works | ✅ | Same |
| 53 | Photo required before publishing | ✅ | Referenced in `admin/practitioners/actions.ts` |
| 54 | **Recommended Therapist badge (admin-granted)** | ✅ | `setPractitionerRecommended` + switch on the admin therapist page; notifies on grant |
| 55 | **Uniform photo background** | ✅🔑 | Built this session — `lib/images/background.ts`, `lib/inngest/photos.ts` |
| 56 | Therapist nav structure | ✅ | `practitioner-header.tsx:24-30` |
| 57–70 | My Income page: settings bar, period logic, cards, QR table, invoice, history | ✅ | `app/(practitioner)/income` + `income/invoice`; invoice content itself is 📋 |
| 71 | 4 automated billing notifications | ✅ | `lib/inngest/income.ts` — window opened, reminder, final reminder |
| 72 | Admin receipt tracking page | ✅ | `app/(admin)/admin/invoices` |
| 73–75 | **Pending Approvals** page, red badge, 7 cards, filters, table | ✅ | `app/(admin)/admin/pending` |
| 76 | Admin treatments: all statuses | ✅ | `admin/treatments/page.tsx:29-35` incl. `verified` |
| 77 | Patient bookings visible in admin | ✅ | `admin/treatments` |
| 78 | Package create: treatment types field | ✅ | `admin/packages/page.tsx:144` writes `domain_ids` |
| 79 | Categories page: approve/edit/delete, pending from onboarding | ✅ | `app/(admin)/admin/categories` |
| 80 | Admin can edit therapist fields | ✅ | `admin/practitioners/[id]/edit-panel.tsx` |
| 81 | Admin analytics: GMV, funnels, cohorts, table, charts | ✅ | `admin/analytics/actions.ts` |
| 81 (last bullet) | **Daily visit metrics** | ✅ | Built this session — `site_visits` table, `components/analytics/visit-tracker.tsx`, chart at `analytics/page.tsx:489` |
| 82 | Dashboard builder — A/B/C | 📋 | Open question |

---

# B2B flow — `b2b_flow_notes_FORMATTED.pdf` (notes 1–120)

All 66 screenshots in this doc corroborate the text; none added a requirement.
The code is the most complete of the three areas — the gap here is **data, not code**:
`organizations` is empty, so none of it has run for real.

| # | Topic | Verdict | Evidence |
|---|---|---|---|
| 1 | Overview / definitions | — | Not a build item |
| 2 | "הטבות לעובדים" nav link on the homepage | ✅ | Added this session — `public-header.tsx:20`, `patient-header.tsx:32`, `mobile-nav.tsx:20`. Styling deliberately plain per your instruction; mockup B03a shows coloured text |
| 3 | WhatsApp button across all B2B screens | 🔑 | Root layout covers every route; inert without the number (patient #1) |
| 4–13 | Business landing: hero, logos, how-it-works, two models, dashboard preview, packages, scheduling, CTA | ✅ | `app/(business)/business/page.tsx` |
| 11 | Package card pre-selects the wizard | ✅ | `page.tsx` → `/business/register?package=` |
| 14–16 | Register / login tabs, company fields, post-login routing | ✅ | `business/register`, `business/login` |
| 17–18 | Sidebar (5 items) + "Send a gift" topbar action | ✅ | `business/dashboard/layout.tsx` |
| 19–21 | Home stat cards, empty state, personalised hint | ✅ | `business/dashboard/page.tsx` |
| 22–24 | Events widget, wizard pre-selection, employee in both cards | ✅ | `business/dashboard/events.ts` |
| 25–28 | Employee table, CSV upload, template, two entry points, dedup by email | ✅ | `business/dashboard/employees` |
| 29–32 | Reports: date filter, 2 stat cards, 4 charts | ✅ | `business/dashboard/reports/actions.ts` |
| 33–35 | Budget: date filter, spend card, purchase history + CSV + invoice | ✅ | `business/dashboard/budget` + `budget/invoice/[kind]/[id]` |
| 36–39 | Retainer: callout, 2 cards, plans table, status badges | ✅ | `business/dashboard/retainer` |
| 40–41 | New-plan form, employee tabs, validation | ✅ | `retainer/page.tsx` + `components/business/employee-picker.tsx` |
| 42 | Start date restricted to the 1st | ✅ | `retainer/page.tsx:53-71` — month options normalised to `-01` |
| 43 | Standing-order confirmation modal | ✅ | retainer page |
| 44 | Remove one employee from a plan | ✅ | `removeRetainerMember` — `retainer/actions.ts:321` |
| 45 | Edit plan: add employees / amount / end date | ✅ | `addRetainerMembers:356`, `updateRetainerPlan:406` |
| 46 | Monthly auto-charge + invoice | ✅ | `lib/inngest/b2b.ts:40` `chargeMonthlyRetainers` |
| 47 | Wallet holds retainer + package credit separately | 🟡 | Depends on patient #55 — the treatments ledger is missing |
| 48 | Enrollment email | ✅ | `lib/inngest/b2b-emails.ts` |
| 49–53 | Team management: table, remove, cancel invite, invite form | ✅ | `business/dashboard/team` |
| 54–63 | Wizard step 1: full-screen, filters, table, banner, CSV, manual add, template | ✅ | `business/send/page.tsx`, `send/actions.ts` |
| 60 | CSV template with BOM for Hebrew Excel | ✅ | BOM present in the template generator |
| 64–65 | Step 2: gift type + amount, live order summary | ✅ | `business/send/constants.ts` + page |
| 66 | Step 3: send now / schedule | ✅ | `send/actions.ts` |
| 67–68 | Step 4: payment + auto invoice | 🟡🔑 | Card rails mocked (`CARDCOM_ENABLED=false`) |
| 69–70 | Step 5: confirmation; dashboard updates | ✅ | send page |
| 71–75 | Employee side: email → auth → wallet → books independently | ✅ | `app/(public)/claim/[token]`, `app/(public)/gift/[token]` |
| 76 | Mockup format note | — | Not a build item |
| 77 | Welcome email on org registration | ✅ | `business/actions.ts:210` emits `org/registered` |
| 78 | 3-day no-action nudge | ✅ | `b2b-emails.ts:89` `orgOnboardingNudge` |
| 79 | Retainer charge failed → urgent email + escalation | ✅ | `b2b-emails.ts:393` |
| 80 | Dormant org (30d) re-engagement | ✅ | `b2b-emails.ts:143` |
| 81 | Birthday / anniversary reminder emails | ✅ | `b2b-emails.ts:214` |
| 82 | Team member invited email | ✅ | `team/actions.ts` |
| 83 | Gift email to employees; scheduled sends held | ✅ | `lib/inngest/b2b.ts:193` `dispatchScheduledGifts` |
| 84 | Invoice auto-generated after payment | ✅ | `budget/invoice/[kind]/[id]` |
| 85 | Monthly retainer billing run | ✅ | `chargeMonthlyRetainers` |
| 86 | Employee added to retainer → enrollment email | ✅ | b2b-emails |
| 87 | Employee removed / plan cancelled early → email | ✅ | b2b-emails |
| 88–89 | X days before birthday / anniversary → HR email | ✅ | `employeeEventReminders` |
| 90 | Retainer end-date warning + auto-stop | ✅ | `b2b-emails.ts:299` `retainerEndingReminder` |
| 91 | Admin notified of new org registration | ✅ | `business/actions.ts` |
| 92 | Employee credit running low / retainer ending | ✅ | `b2b-emails.ts:464` `employeeCreditReminders` |
| 93 | Unused gift credit reminder (7d, then monthly) | ✅ | Same function |
| 94 | Admin package management | ✅ | `app/(admin)/admin/packages` — but see the data gap |
| 95 | Admin event types | ✅ | `admin/b2b-settings/actions.ts:74-87` `saveEventTypes` |
| 96 | Admin pricing & minimums | ✅ | `app/(admin)/admin/b2b-settings` |
| 97 | Admin organization management | ✅ | `app/(admin)/admin/organizations` + `org-detail-dialog.tsx` |
| 98 | Financial records / re-issue invoices | ✅ | `admin/organizations/transactions` |
| 99 | Landing page content editable without deploy | ✅ | Cards and packages were already editable via `/admin/b2b-settings`; hero, headings and CTAs added as a `landingCopy` override layer |
| 100–120 | Internal B2B analytics (funnel, activation, engagement, product, retainer, employee, revenue) | ✅ | `app/(admin)/admin/b2b-analytics/actions.ts` — **all metrics read zero today (0 organizations)** |
