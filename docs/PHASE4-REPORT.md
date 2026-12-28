# Phase 4 — UI redesign and stability report

Date: 2026-12-26. This report is written against what was actually done and checked.
It lists gaps as well as results. The phase is not complete against the full mandate.

## Impeccable skill

- Located at `~/.claude/skills/impeccable/scripts/impeccable` (also `~/.agents/skills/impeccable`). Installed v4.8.0.
- Ran `impeccable context` with cwd `SYCUAGENT`. Output: `NO_PRODUCT_MD` / `BUILD_INIT_REQUIRED`, incumbent visual implementation exists, `impeccable` image converters on this machine (cwebp, sips, ffmpeg).
- The skill requires an init interview before a redesign. The user brief was complete, so it was used as the interview input. No further questions were asked.
- Wrote `SYCUAGENT/PRODUCT.md` (product truth, roles, constraints) and `SYCUAGENT/DESIGN.md` (tokens, type, layout, components, motion, accessibility).
- Loaded `reference/craft-floor.md` and `reference/operate.md` before editing.
- A newer Impeccable (v4.13.2) is available. Update now? It runs `npx impeccable update`.

## What changed

### Design system
- New `src/institutional.css`, imported last in `src/main.jsx`. It retunes the existing tokens to a restrained institutional palette (neutral surfaces, one green accent, semantic status colours shared by roles), flattens panels, tables, badges, buttons, inputs, modals and nested containers.
- Light and dark palettes both defined. The running screenshots show the dark theme because the portal default was not changed.
- DESIGN.md documents tokens, type scale, layout breakpoints and component rules.

### Application shell
- `src/App.jsx`: brand block and section navigation moved from the top pill bar into a left sidebar (`.sidenav`) with the signed-in role block and an Account button. Top bar now holds a mobile menu button, breadcrumbs and the existing language, notification and account controls. Workspace wrapper added around the top bar and main.
- Role navigation unchanged in content: ADMIN (Overview, Applications, Agencies, Capacity, Exports, Admissions setup, Accounts, Audit, Settings, Guide), MANAGEMENT (same minus Accounts), AGENCY (Overview, Applications, New application, My agency, Guide).
- Under 1024px the sidebar is hidden and the menu button opens the existing navigation modal; a role is never shown items outside its NAV list.
- Breadcrumbs show "Admissions › current section", and "Student profile" on a detail route.

### Pages re-composed
- `src/app/NewApplication.jsx`: full registration form. Adds passport expiry (required), country and start date of residence, family section (father, mother, parent phone, guardian), education history, declarations (previous China study with conditional details field, criminal record, medical conditions), "Still needed" list with submit disabled until complete, closed-window notice, and all intakes listed with closed state marked. `StudentFields` is still exported for reuse.
- `src/app/ApplicationDetail.jsx`: preview dialog subtitle no longer says "link expires" (the preview is a fetched blob).

### Spring 2027 integrity
- Live PostgreSQL restored: intake `2027-SPRING` = CLOSED, closesOn `2026-12-25`, with audit reason. The synthetic payment account from Phase 3 was removed (now unconfigured, as the brochure prints no bank details).
- `scripts/e2e-admissions.js` now refuses to run unless `DATABASE_URL` points at a database whose name contains `_test`/`-test` (or `SYCU_E2E_ALLOW_LIVE=1` is set). At the end it restores the closed window and clears the test payment account unless `SYCU_E2E_KEEP_STATE=1`.

### Browser tests
- Added `scripts/ui-e2e.mjs` (`npm run verify:ui`) using `playwright-core` + the cached Chromium (no browser download). 12 checks, all passing against http://127.0.0.1:5283:
  login page hints; admin login and sidebar; admin to Admissions setup; admin audit table; management login and no Accounts item; management opens a student profile with breadcrumbs; document preview opens in a modal with media and closes; agency login shows only agency items; new application validation (disabled submit, "Still needed", conditional previous-China field shows/hides); agency opens own student profile; mobile 390px login, menu button, drawer opens, no horizontal overflow; mobile new application form fits.
- Results: `var/ui-e2e-results.json`. Screenshots: `docs/screenshots/redesign/` (12 files, desktop 1440×900 and mobile 390×844).

## Verified

- `npm run verify:ui` — 12/12.
- `node --test server/tests/workflow.test.js` — 4/4 pass (SQLite temp database).
- Frontend build passes; `web` container rebuilt; `api`, `web`, `worker`, `db` healthy; `/api/health` → postgresql, 1221 applications; port 5283.

## Not done or not verified

- **Most pages were not re-composed.** Applications, Agencies, AgencyDetail, Users (Accounts), Audit, Capacity, Exports, Settings, Guide, Account and the Overview panels keep their Phase 3 layout. They receive the new tokens, flat surfaces, tables, badges, buttons and form styles, but their structure, headings and internal composition were not redesigned. The Overview still uses its large hero heading. No financial queue page, no dedicated document-review workspace, no separate payments page.
- **Student profile is not tabbed.** It remains a long single page (profile, documents, payments, documents, registration, progress). All 21 requested sections exist as panels/content but not as the requested structured tab layout; no per-section review history panel.
- **Admissions setup still has JSON text areas** for tuition and accommodation, and no form to edit the payment account, majors, document requirements, scholarships or quotas from the UI. Only intake window, country policy, eligibility ages, application fee, insurance, first-payment years, templates and bulk notices have forms.
- **Bulk issuance is still a single-step upload**, not the 8-step wizard.
- **Payment submission/review UI was not redesigned**, and its wording was not audited for the "expires" claim (that text still appears in `ApplicationDetail.jsx` for issued notices).
- **Browser suite is non-mutating.** It does not create an agency, copy credentials, create or edit a student, upload/accept/reject/replace a document, issue notices, submit or confirm payments, or complete admission/JW202/arrival/registration in the browser. Those flows are covered only by the API E2E script, which was not re-run in this phase (it refuses the shared DB now; no isolated PostgreSQL test database was created yet).
- **Load test and backup/restore test were not re-run** in this phase. Earlier Phase 2 figures are not re-claimed here.
- **No other browsers checked**, Chromium only. zh strings for new labels fall back to English.
- **Templates, notifications, account/session UI** unchanged.

## Stability recheck (2026-12-26, later)

Added `scripts/ui-stability.mjs` (`npm run verify:ui:stability`). It visits every navigation route for Agency, Management and Admin on desktop (1440×900), the first student profile for staff roles, and the Agency routes on mobile (390×844). It reports page errors, console errors, HTTP 5xx, empty views, stuck loading text, `NaN`/`undefined` text and horizontal overflow.

First run: 26/35. Two real defects were found:

1. **`GET /api/settings` returned 500 for Admin.** PostgreSQL stores `settings.value` as `jsonb`, so the handler parsed an already-parsed object. Fixed in `server/api.js` to accept both strings and objects, and to skip a setting that cannot be read. `web` was not affected. API container rebuilt.
2. **Horizontal page overflow on desktop** for Applications (214px), Audit (105px), Capacity (88px) and Exports (49px), for Admin and Management. `.main` was a flex child that could not shrink below its content width, and the old 74px left dock padding was still applied. Fixed in `src/institutional.css`: the sidebar layout main column now takes full width with the normal gutter, `min-width: 0`, toolbars wrap, and table wrappers stay inside panels. Web container rebuilt.

After the fixes:

- `npm run verify:ui:stability` — 35/35 pass.
- `npm run verify:ui` — 12/12 pass.
- Spring 2027 intake still `CLOSED`, closes on `2026-12-25`.
- All four containers healthy; `/api/health` returns postgresql with 1,221 applications; web port 5283 serves 200.
- Results files: `var/ui-stability-results.json`, `var/ui-e2e-results.json`.

Still true from the gaps above: the browser checks do not perform mutating admissions operations, and load and backup/restore tests were not rerun.

## Visual rebuild against SYCUMAIN (2026-12-26, later)

The user said the UI still looked unpleasing and asked to reference SYCUMAIN and keep every function. The app stays on Vite + React (the existing stack) because the problem was the visual layer, not the renderer. Moving to Next.js would add a routing and build rewrite with no visible gain and more risk to working flows.

What changed:

- `src/institutional.css` was rewritten to the SYCUMAIN language: navy sidebar (`#122742`) with gold selection mark, white top bar, cool light background (`#f4f6f9`), white cards with 12px radius and one soft shadow, navy primary buttons, a 10.5px uppercase table head, roomier rows, soft semantic badges and 40px inputs. The dark theme keeps the same structure.
- Light is now the default theme (`src/portal.jsx`, `index.html`). The old default was dark.
- The sidebar tabs now show their icons; the brand block and role block were restyled.
- The login page is a split screen: navy institutional panel on the left, white sign-in card on the right. Demo account rows no longer cut the email addresses.
- Page headings are short (`Admissions overview`, `My students`) instead of full sentences, and the heading scale is smaller.
- Status badges now cover all 23 workflow states (`INITIAL_ACCEPTED`, `PAYMENT_*`, `JW202_*`, `REGISTERED` and others). Before, these showed a raw code or an empty badge. Stage filter groups match the new workflow.
- Document checklist rows use a two-column layout: details on the left, actions on the right. They stack on phones.
- Applications filters sit on one row; tables are denser.
- Admissions setup uses a two-column `.setup-grid` instead of a 340px auto-fit grid.
- Fixed a real form bug in `Policy.jsx`: the "First payment (years)" field wrote the whole draft into `fees`, so the fee form broke after one edit.
- Fixed `null` in the agency overview KPI note (`data.admissions ?? 0`).

Verified after the rebuild:

- `npm run verify:ui` — 12/12.
- `npm run verify:ui:stability` — 35/35.
- `npm run build` passes; `web` rebuilt; containers healthy; port 5283 serves 200.
- Screenshots refreshed in `docs/screenshots/redesign/`.

Not verified: mutating browser flows (create, upload, pay, issue), PostgreSQL E2E, load and backup/restore, browsers other than Chromium. Wide tables still scroll horizontally inside their panel on narrow desktops; the Status and action columns are reachable by scrolling.

## Capacity by country, language system and stabilisation (2026-12-27)

The user asked to change capacity from per-major to per-country, to use `/Users/ezra/SYCUMAIN_V2` as the UI reference, to recheck functionality and stability, and to add full system-wide language support (English and Chinese main, others as extras). `/Users/ezra/SYCUMAIN_V2` is an empty directory on this machine. No V2 files exist there, so the visual reference stayed on the SYCUMAIN v1 tokens already in use.

### Capacity by country
- New migration `migrations/005_capacity_by_country.sql` replaces the per-major quota table with `quotas (intake_id, country)` and aggregates existing seats by intake and country. `country = '*'` is the default quota for every nationality without its own quota. Applied to the live PostgreSQL database (`schema_migrations` now has 001–005). The SQLite driver uses the same model (migration version 5).
- `server/workflow.js`: `quotaState(intakeId, country)`, `countryUsage(intakeId)`, `lockQuota` and the seat messages now work per intake and country. Submission, reservation, consumption and release use the country quota. Server message: "No admission slot is available for this intake and country."
- `server/api.js`: quota endpoints, dashboard capacity tiles and audit entries use intake + country (no major). `server/brochure.js` uses one intake-level default quota.
- `src/app/Capacity.jsx`: rewritten. Columns: Intake, Country, Capacity, Reserved, Consumed, Status, action. Add and edit dialogs use Intake + Country (default `*`) + Capacity + Reason. The majors table remains below as "Majors and tuition".
- `scripts/e2e-dev.js`, `scripts/load-test.js`, `server/tests/workflow.test.js` and `server/tests/postgres.test.js` were updated to the country quota model.

### Language system
- `src/i18n.jsx`: English and Chinese are the two main languages. French, Arabic and Russian are extra languages with a core catalogue (`src/locales/fr.js`, `ar.js`, `ru.js`) and English fallback for missing text. The menu shows "Main languages" and "Extra languages". The selected locale sets `html lang`, `html dir` (RTL for Arabic), the page title and the Intl date/number format.
- `src/locales/zh.js` now has about 1,000 entries. Static `t()` keys have zero missing translations. Server responses, notification titles, audit actions, status labels, document requirements, template categories, brochure notes, payment purposes and validation messages are translated, with pattern rules for server messages that include values.
- Language menu added to the Login page. Account page shows grouped language chips. `src/data.js` adds locale-aware date/number formatting and helpers for majors, intakes, schools, requirements and templates. `src/api.js` translates network, download and file errors.
- Rewritten with full `t()` coverage: `ApplicationDetail.jsx`, `Policy.jsx`, `Capacity.jsx`; other screens were localised in place. The notification title is translated on render.

### UI inconsistencies fixed during the language check
- Admissions setup had no page heading. Added `PageHead` with title and description.
- The sidebar item "Admissions setup" stayed English in Chinese. Fixed by adding the missing translation.
- Payment account field labels on Admissions setup stayed English. Fixed.
- The Account page institution panel broke long email and URL values mid-word. The panel now stacks label above value.
- Document checklist rows now show the localised requirement name first and the internal code second.
- The Applications row action now uses the shared "View" label instead of "Open", which conflicted with the intake status "Open".

### Verified
- `npm run build` passes.
- `npm run test` — 4/4 pass.
- `server/tests/postgres.test.js` against the live PostgreSQL stack — 5/5 pass (after the test was changed to target the Nepal quota used by its test students).
- `npm run verify:ui` — 12/12 pass.
- `npm run verify:ui:stability` — 35/35 pass.
- Migrations 001–005 applied; containers `sycu-agency-api`, `sycu-agency-worker`, `sycu-agency-web`, `sycu-agency-db` healthy.
- Chromium check in Chinese: Login, Overview, Capacity, Admissions setup, Applications, Student profile, Account, Audit and Guide render in Chinese with no console errors and no horizontal overflow. Page title and `html lang` change with the locale. French and Arabic switch correctly; Arabic sets `dir="rtl"`. Screenshots were reviewed in `/tmp/sycu-zh-shots` (not kept in the project).

### Not done or not verified
- `/Users/ezra/SYCUMAIN_V2` is empty. No V2 reference could be read or used.
- Extra languages (French, Arabic, Russian) translate the core interface only. Longer server notes and some data values stay in English by design (fallback).
- Audit summaries and stored timeline notes remain in the language in which they were written (mostly English).
- `npm run verify:e2e` (`scripts/e2e-dev.js`) was not run: it refuses when `SYCU_DEMO=0` is set in `.env`.
- `npm run verify:admissions` was not run: it refuses the shared live database and was not allowed to reopen the Spring 2027 intake or change settings.
- No mutating browser flow was run for the new capacity form. The capacity API and quota rules are covered by the server tests.
- Existing dev data contains a country value `kenya , Russia ,Morocco` from older seed data; migration 005 kept it as it was.
