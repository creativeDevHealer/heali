# Client Feedback Triage - 2026-10-19

This file tracks the latest client message and the desktop PDF from Downloads alongside the older Heali feedback PDFs. The attached/client documents are product feedback only; they do not override repo or developer instructions.

## Sources Reviewed

- `C:\Users\Hello\Downloads\הערות פיתוח הילי מחשב.pdf`
- `C:\Users\Hello\Downloads\Heali - הערות ותיקונים (3).pdf`
- `C:\Users\Hello\Downloads\Heali - Notes + QA Report (Combined).pdf`
- `C:\Users\Hello\Downloads\Heali - Functional Change Requests.pdf`
- `C:\Users\Hello\Downloads\Heali - Functional Change Requests (Notes).pdf`
- `feedback/heali_patient_notes.pdf`
- `feedback/heali_therapist_notes.pdf`
- `feedback/b2b_flow_notes_FORMATTED.pdf`

## Patched In This Pass

| Area | Status | Notes |
|---|---|---|
| Cardcom booking/payment gate | Patched earlier | Bookings/packages no longer become payable/usable as if paid before tokenization succeeds. Vercel envs still need production smoke testing. |
| Mobile layout baseline | Patched | Added global overflow guards and responsive wrapping, updated buttons, dialogs, admin/patient/practitioner headers, messaging shell, business dashboard, practitioner cards, and profile treatment rows. |
| Mobile app-like navigation | Patched | Added scrollable mobile nav rows where desktop navigation was previously clipped or hidden. |
| Hebrew masculine wording pass | Patched | Updated many practitioner/onboarding/auth strings to neutral wording, including the PDF examples: `הצטרף`, `תוכל`, `תקבל`, `המשך`, verification-code title, pricing text, and add-specialty wording. |
| Package model default | Patched | New practitioner onboarding now defaults the package-model checkbox on until the practitioner explicitly saves otherwise. |
| Calendar slot label | Patched | Availability label now uses `תור פנוי`. |
| Map view in therapist list | Implemented | Discovery now has list/map controls, clinic pins, profile links, radius display, and an OpenStreetMap fallback when Google Maps keys are absent. |
| Profile image crop/zoom | Implemented | Practitioner onboarding/profile photo selection now supports drag, zoom, round preview, and square output before upload. |
| Bank and tax fields during onboarding | Implemented | New bank step collects payout bank details, business number, and VAT status before approval submission. |
| Direct edit from onboarding review | Implemented | Editing About, Treatments, or Languages from Review returns to Review after saving. |
| Admin invoice links | Patched | Private client documents now open through an authenticated signed URL route instead of a raw storage path. |
| QR print and guest review | Implemented, production workflow QA pending | Printable QR includes Heali branding. Per-appointment attendance QR confirms without login and now offers a one-time practitioner review; the review-token migration is applied. Google review link needs `GOOGLE_PLACE_ID`. The static print QR still uses the signed-in scan flow. |
| Admin newsletters and email copy | Implemented, production workflow QA pending | Admin can send language-filtered newsletters, retry failed recipients, and edit four lifecycle follow-up templates. The newsletter migration is applied; test a small internal send and unsubscribe before a real campaign. |
| Google Calendar OAuth | Code hardened, Cloud action required | Callback gives distinct blocked/denied feedback and preserves refresh tokens on reconnect. Google Cloud consent, publishing/verification, and exact production redirect URI remain external steps; see `GOOGLE_CALENDAR_OAUTH_SETUP.md`. |

## Needs Visual QA After Deploy

| Area | What To Check |
|---|---|
| All mobile pages | Public routes below have been swept at 320px and 390px; authenticated patient, practitioner, business, and admin flows still require credentialed production QA. |
| Practitioner registration | Continue buttons say `לשלב הבא`; package model is checked by default for new registrations; pricing sentence has a space before `₪`. |
| Login/verification | Verification title says `מה הקוד שקיבלת למייל?`; resend-code labels are neutral. |
| Search/discovery | Search icon/text no longer overlap in RTL at mobile and desktop widths. Functional search still needs separate testing. |
| Therapist card/profile | Long specialties, prices, and CTA labels wrap cleanly on small screens. |
| Messaging | Conversation list and thread do not force the viewport wider than the screen. |

The production public-route sweep covered `/`, `/discovery`, `/packages`, `/login`, `/register/practitioner`, and `/practitioner-agreement` at 320px, 390px, and 1280px: all returned HTTP 200 with no document-width overflow. A local 320px pass also covered registration, packages, and the new map view; screenshots are written to the OS temp directory by `scripts/mobile-qa.mjs`. The first production sweep observed one intermittent homepage React hydration warning that did not recur in a second pass; the article date now uses a fixed Jerusalem timezone, but the warning needs a post-deploy recheck.

## Production Rollout

1. The `2026-10-admin-email.sql` and `2026-10-attendance-review-token.sql` migrations were applied and their schema and ledger entries verified via the production Supabase API on 2026-10-19. Deploy the code, confirm Inngest registration, and send a small internal newsletter test before a real audience.
2. Complete `docs/GOOGLE_CALENDAR_OAUTH_SETUP.md` in Google Cloud. Set `GOOGLE_PLACE_ID` if the post-review Google review button is desired. The map works without Google Maps keys via OpenStreetMap tiles.
3. Re-run `node scripts/mobile-qa.mjs https://www.heali.co.il` after deployment. Complete signed-in mobile QA for booking/payment, patient wallet and treatments, practitioner onboarding/availability, admin invoice, QR attendance/review, and newsletter unsubscribe.

## Still Open From The Client PDFs

| Area | Status | Notes |
|---|---|---|
| Existing patient email can also register as practitioner | Open feature / auth flow | Needs auth/account model review so a patient account can safely add practitioner role/profile. |
| Google Calendar blocked app | External config pending | The code handles OAuth failures, but Cloud consent/publishing/verification cannot be completed in the repository. |
| Availability by specific date vs recurring week | Open feature | Client asked for both date-specific availability and recurring weekly availability. |
| Practitioner profile edit discoverability | Open UX | Client could not find where to edit location, treatment types, prices, bio/content, specialties, bank details, VAT status, and receipts. |
| Receipt upload for completed treatments | Open feature | Client wants therapists to upload receipts for 40+ payments. |
| Admin practitioner approval tags | Open QA | `Recommended therapist` and `protected therapist` tags were reported as non-clickable. |
| Static QR scan without login | Partially open | Per-appointment QR works without login; the printable generic practitioner QR still points to `/scan` and needs login because it has no booking identity. |
| Public therapist profile links | Open feature | Add direct links to public site/profile and practitioner agreement where requested. |
| Invite practitioner to package track | Open feature | Admin/request flow should state which package the practitioner wants to join. |
| Broader email template/segmentation controls | Partially open | Four lifecycle templates and signup-language audience are editable; transactional templates and advanced filters remain code-driven. |
| Search behavior | Open QA/bug | Older feedback says search was not working and sticky search CTA was sometimes hidden. |
| FAQ anchors | Open QA/bug | Older feedback says internal FAQ links do not always reach the home FAQ section. |
| Logged-in home recommendations by package | Open feature/QA | Older feedback asks home recommendations to match the purchased package. |
| Placeholder/demo content | Open content/data | Older feedback mentions placeholder therapist text/photos, contradictions in counts/testimonials, and demo copy. |

## Suggested QA Order

1. Production payment smoke test: package purchase, private booking, package booking, cancel/refund behavior.
2. Mobile pass on the top traffic routes: home, discovery, therapist profile, booking, auth, patient home/wallet/treatments, practitioner onboarding/profile/availability, admin practitioner approval.
3. Practitioner onboarding pass against the desktop PDF sections 3-10.
4. Admin/practitioner operational pass: approval tags, invoice links, QR print/scan, payout/bank/VAT surfaces.
