# Phase 3 — Admissions workflow report

Date: 2026-12-26. System: SYCU Agency Admissions System (`SYCUAGENT`).
Source rules: the Spring 2027 brochure (age, country lists, majors, fees, checklist, 15-day pre-admission validity, two JW202 stages for 4.5-year undergraduate options).

## Running system

- New stack: `http://127.0.0.1:5283` (Caddy + API + worker + PostgreSQL 16, project `sycu-agency`).
- Login page shows the three presentation accounts (`SYCU_LOGIN_HINTS=1`; remove it and its mount for production).
- Legacy SQLite ports 5183/5190 are stopped. Start them with `npm run dev` and `npm run server` if needed.
- SYCUMAIN was not touched.

## Implemented

1. **Configuration (not hardcoded)** — settings `countryPolicy`, `eligibility`, `fees`, `paymentAccount`, `workflow`, `documentRules`, plus the `document_requirements` rows. Seeded by `scripts/seed-brochure.js`; changed by Admin/Management through PUT `/settings/:key` with a mandatory reason and an audit record. Only Admin changes the payment account.
2. **Spring 2027 intake** — seeded closed (window 26 Oct – 25 Dec 2026). Reopening needs a reason; submission refuses a closed window or a passed closing date. The test script reopened it to 31 Jan 2027, so both databases currently show it open.
3. **Majors** — the five brochure options, 4.5-year ones stored with fractional years (`migrations/004_major_years.sql`).
4. **Student data** — passport expiry, residence country and start date, family, education and declarations. Age is calculated from date of birth.
5. **Eligibility** — age 18–30 at intake start; banned, suspended and "one year in China" country categories; under-18, over-30 and country blocks need a recorded staff exception with approval reference.
6. **Documents** — 15 requirements numbered as the brochure checklist, conditional items for previous China study and minors. Upload validation: MIME sniffing, per-requirement types, photograph 295×413 minimum and 200 KB maximum, six-month validity with issue date, video MP4. Statuses ACCEPTED / REJECTED / replacement-requested / SUPERSEDED; versions kept; accepted files locked; agency and internal comments; inline preview and download with authorisation and audit.
7. **State machine** — 23 stages from Draft to Registered. Guards: all required documents accepted before initial acceptance; payment states only through payment functions; JW202 only during JW202 processing and only when complete; arrival before registration; checklist and all payments confirmed before Registered. Every step is role-checked and audited.
8. **Notices** — upload of the institution's own PDF/image (no invented content): pre-admission (15-day expiry, shown with days left), admission notice, JW202 with Stage 1 / Stage 2. Undergraduate Stage 1 keeps the process open and creates the first 1.5-year payment request; Stage 2 needs that payment confirmed.
9. **Bulk pre-admission** — per-agency upload mapped by application reference; one notice record per student; per-student success/failure report.
10. **Payments** — staff requests (application fee RMB 1,000, first 1.5-year payment, tuition, other) with fee and account snapshot frozen at request time. Agency uploads proof (reference, date, amount, note, screenshot). Staff preview, Confirm or Reject with reason. A screenshot never confirms a payment.
11. **Templates** — staff upload official templates (PDF, image, DOCX, XLSX), replace versions, publish/unpublish; agencies see and download published ones only.
12. **Arrival and registration** — arrival date and confirmer; checklist from the workflow settings; checklist can be saved before completing registration; Registered requires it all.
13. **UI** — `ApplicationDetail.jsx` rewritten as the central student profile (profile, documents, payments, official documents, provincial review, arrival, registration, timeline). New `Policy.jsx` ("Admissions setup") for configuration, templates and bulk pre-admission.
14. **Notifications and audit** — in-platform notifications and queued email on each stage, payment and notice event; audit log and chain intact.

## Preserved

Existing architecture (React 18 + Vite, Node, PostgreSQL/SQLite dual driver, AES-256-GCM storage, outbox, worker, export mapping). Existing data migrated in place: 1,211 applications still present; old statuses mapped (`PRE_ADMISSION_APPROVED`→`INITIAL_ACCEPTED`, `DOCUMENTS_PENDING`→`DOCUMENTS_REQUIRED`, `VISA_DOCUMENT_PENDING`→`JW202_PROCESSING`, `VISA_DOCUMENT_READY`→`JW202_ISSUED`, `COMPLETED`→`REGISTERED`).

## Database changes

- `migrations/003_admissions.sql`: new columns on students, applications, notices, documents, document_requirements; tables `payment_requests`, `payment_submissions`, `templates`; status remap.
- `migrations/004_major_years.sql`: `majors.years` becomes `numeric(4,1)`.
- SQLite: schema version 4 in `server/db.js` + `server/schema-v4.js` (same changes).

## APIs added / changed

- Added: `/admissions/config`, `/templates` (GET, POST, PATCH, version, file), `/payments` (GET), `/applications/:id/payment-requests`, `/payments/:id/proof`, `/payments/:id/proof/file`, `/payments/:id/confirm`, `/payments/:id/reject`, `/applications/:id/eligibility-override`, `/applications/:id/provincial-review`, `/applications/:id/arrival`, `/applications/:id/registration`, `/agencies/:id/notices/bulk`.
- Changed: `POST /applications/:id/documents` (new statuses, validation, `issuedOn`), `PATCH /documents/:id/review` (replacement flag, comments, no legacy auto-transition), `GET /documents/:id/file?preview=1`, `POST /applications/:id/notices` (upload required, stages, expiry), `PATCH /intakes/:id` (reason required), `PUT /settings/:key` (new keys, Management allowed except payment account), `/meta`, `/applications/:id` detail (payments, notices, checklist, eligibility, next steps), exports use `REGISTERED`.

## Verification

| Check | Result |
|---|---|
| `scripts/e2e-admissions.js` against PostgreSQL stack :5283 | 79 / 79 |
| `node --test server/tests/workflow.test.js` (SQLite temp server) | 4 / 4 |
| `node --test server/tests/postgres.test.js` against :5283 | 5 / 5 |
| `npm run build` | pass |

The E2E script covers the 26-step scenario, negative cases (suspended country, minor, photo size, expired document, missing issue date, cross-agency read and upload, agency self-approval, agency confirming payment, confirm before proof, JW202 raw transition), replacement and version history, payment reject and resubmit, the undergraduate two-JW202 pathway with the 1.5-year payment gate, bulk upload with one wrong reference, templates, and the audit trail.

Not run or not covered:

- `scripts/e2e-dev.js`, `scripts/verify-access.js` and `scripts/load-test.js` were written for the previous 17-stage flow. They were not updated or rerun. The new verification is `scripts/e2e-admissions.js`.
- No automated browser tests. The UI was checked by opening the real application at :5283: login page with presentation accounts, a full Registered student profile, and Admissions setup. Screenshots: `docs/screenshots/01-login.png`, `02-application.png`, `03-admissions-setup.png`. The profile screenshot was taken in a narrow panel, so the two-column profile looks cramped there; it is meant for desktop width.
- The `impeccable` skill was invoked by the user, but its scripts are not present in this project, so its context/playbook steps could not run. The UI work follows its stated principles directly.
- Editing existing student details from the new profile page was not rebuilt as an inline form; the API (`PATCH /applications/:id`) accepts the new fields and the "New application" page was not changed to collect family, education and declarations. This is an outstanding UI gap.
- Capacity page and Legacy Settings page were not redesigned; country quota use is shown in the profile. JSON editing is used for the fee tables in Admissions setup.
- Email delivery depends on the configured outbox provider (unchanged from Phase 2).

## How to test

Open `http://127.0.0.1:5283`, use the presentation box on the login page:

- Management: `management.dev@sycu.edu.cn` — review queues, documents, payments, JW202, arrival, registration, Admissions setup.
- Admin: `admin.dev@sycu.edu.cn` — everything above plus payment account, bulk pre-admission notices, accounts, settings.
- Agency: `agency.dev@northline.edu` (Northline, has 1,200+ applications) or create a new agency as Admin and copy its temporary password from the confirmation dialog.

The E2E data is synthetic (names end with a six-character suffix and live in the dev database).
