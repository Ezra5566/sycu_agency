# UI component functionality matrix — Phase 1B

Status legend:
- **API-verified**: the operation was executed against the running API this phase (script `scripts/verify-access.js`, `scripts/e2e-dev.js`, or a targeted request) and the database changed.
- **Rendered**: the screen was opened in the browser at 1440×950 with the stated role; its data came from the API.
- **Not exercised**: wired in code to a real endpoint, but the control was not clicked this phase. Do not treat it as proven.

No screen uses mock data. Every list, counter and table comes from `/api/*`; `meta` and `settings` provide institution data.

## Global shell (`src/App.jsx`, `src/portal.jsx`)

| Control | Action | Backend | Persisted | Permission | Validation | States | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Sign-in form | Create session | `POST /auth/login` | Session row | Public | Email shape, lockout, rate limit | Busy, error toast | API-verified for three roles |
| First-login password modal | Force password change | `POST /auth/change-password` | Password hash, flag cleared | Signed-in user | 10+ chars, letters + digits, match | Forced, error, success | API-verified; server now blocks all other endpoints until changed |
| Language menu (EN/ZH/FR/AR/RU) | Switch locale | none | `localStorage` | Any | — | AR sets RTL | Rendered (EN/ZH); fr/ar/ru fall back to English |
| Notifications bell | List notifications, mark read | `GET /notifications`, `POST /notifications/:id/read`, `/read-all` | Read flag | Own audience/agency | — | Badge count | Rendered; read actions API-verified |
| Account menu → password | Change own password | `POST /auth/change-password` | Yes | Self | Same rules | Error, toast | Not exercised (modal shared with the forced flow above) |
| Account menu → MFA | Enrol/activate/disable TOTP | `POST /auth/mfa/*` | Secret + flag | Staff only | 6-digit code | Error | Not exercised |
| Sign out | Revoke session | `POST /auth/logout` | `revoked_at` | Self | — | Confirm modal | Not exercised (API exists; session revocation tested in unit suite) |
| Navigation / mobile bar | Route change | none | URL hash | Role-filtered | — | Active state | Rendered for ADMIN, MANAGEMENT, AGENCY |

## Overview (`src/app/Overview.jsx`)

| Control | Action | Backend | Persisted | Permission | Status |
| --- | --- | --- | --- | --- | --- |
| KPI cards | Counts by status, documents, capacity, migration | `GET /dashboard` | Read-only | Role-scoped (agency sees own) | Rendered for all three roles |
| Recent applications table | Rows, status badges | `GET /dashboard` | Read-only | Role-scoped | Rendered; 6 rows for staff, 4 for Northline |
| View all | Go to Applications | route | — | Role | Rendered |
| Review queue | Applications filtered to review | route | — | Staff | Not exercised |
| Contract panel (agency) | Contract dates, status, country | `GET /dashboard` | Read-only | Agency | Rendered; start date now displays |
| Notices table (agency) | Download issued PDFs | `GET /notices/:id/file` | Audit entry | Own agency | API-verified (pre-admission, visa) |
| Brand and institution text | From settings | `GET /meta` | Read-only | Any | Rendered |

## Applications list (`src/app/Applications.jsx`)

| Control | Action | Backend | Persisted | Status |
| --- | --- | --- | --- | --- |
| Search box | Filter by ref, name, passport, agency | `GET /applications?q=` | Read-only | Rendered; server-side LIKE |
| Status / intake / major filters | Server-side filtering | query params | Read-only | Not exercised in UI; API filters exist (E2E reads with filters during load) |
| Pagination | Page/pageSize | query params | Read-only | Not exercised |
| Row | Open detail | `GET /applications/:id` | — | Rendered previously; API-verified |
| New application | Open form | route | — | Rendered for agency |

## Application detail (`src/app/ApplicationDetail.jsx`)

| Control | Action | Backend | Persisted | Permission | Status |
| --- | --- | --- | --- | --- | --- |
| Status transition buttons | Workflow move with note | `POST /applications/:id/transition` | Status + event + audit | Role matrix | API-verified across the full lifecycle |
| Request information | Transition to `INFORMATION_REQUIRED` with note | same | Yes | Staff | API-verified |
| Approve pre-admission | Transition with eligibility + slot check | same | Yes, reserves seat | Staff | API-verified (`quota available 9`) |
| Issue pre-admission / admission / visa notice | Render or upload PDF, version it | `POST /applications/:id/notices` | Notice row + file + status | Staff | API-verified (PDF 5,850 bytes; visa upload) |
| Documents upload | Add version | `POST /applications/:id/documents` | Encrypted blob + row | Agency, stage 2 | API-verified |
| Accept / reject / request replacement | Review with reason | `PATCH /documents/:id/review` | Review fields + audit + notification | Staff | API-verified (reject, accept, replace, re-accept) |
| Download document | Authenticated stream | `GET /documents/:id/file` | Audit entry | Owner agency or staff | API-verified in unit suite; foreign access 404 |
| Download notice | Authenticated stream | `GET /notices/:id/file` | Audit entry | Owner agency or staff | API-verified |
| Notes / comments | Internal note and agency-visible comment | transition note / info request | Event + audit | Staff | API-verified through information request |
| Passport amendment | Staff-only identity change with reason | `PATCH /applications/:id` | Student row + event | Staff; agency blocked | Not exercised (agency edit path API-verified) |

## New application (`src/app/NewApplication.jsx`)

| Control | Action | Backend | Persisted | Status |
| --- | --- | --- | --- | --- |
| Student fields | Draft data | `POST /applications` | Student + application | API-verified (7 drafts created across runs) |
| Validation | Passport, country, name, DOB, nationality, major, intake | server + client | — | API-verified (duplicates, closed intake, missing fields) |
| Save draft / Submit | Create then submit | `POST /applications/:id/submit` | Status + event | API-verified |

## Agencies (`src/app/Agencies.jsx`) and Agency detail (`src/app/AgencyDetail.jsx`)

| Control | Action | Backend | Persisted | Permission | Status |
| --- | --- | --- | --- | --- | --- |
| Search | Filter list | client-side | — | Staff | Rendered |
| Create agency + first account | Insert agency, provision user | `POST /agencies` | Yes, temp password returned | ADMIN only | API-verified (SYCU-AG-004); Management gets 403 |
| Edit contract / profile | Update with reason | `PATCH /agencies/:id` | Yes + audit | Staff | API-verified (`2028-06-30`) |
| Suspend / reactivate | Status + session revocation | `POST /agencies/:id/status` | Yes + audit | Staff, or agency on itself with limits | API-verified (suspended login 403, reactivated login 200) |
| Add agency user | Provision account | `POST /agencies/:id/users` | Yes, temp password | ADMIN | Not exercised in UI; API exists and is covered by the first-account path |
| Contract history | Audit slice for the agency | `GET /agencies/:id` | Read-only | Staff | Rendered |

## Capacity (`src/app/Capacity.jsx`)

| Control | Action | Backend | Persisted | Status |
| --- | --- | --- | --- | --- |
| Intake filter | Filter rows | client-side | — | Rendered |
| Add capacity | New quota | `POST /quotas` | Yes + audit | API-verified |
| Update capacity | Change with reason | `PATCH /quotas/:id` | Yes + audit | API-verified (lower bound enforced) |
| Major table | Tuition and status | `GET /majors` | Read-only | Rendered |
| Major create/edit | Admin configuration | `POST/PATCH /majors` | Yes + audit | API-verified (QA major, tuition changed) |

## Exports (`src/app/Exports.jsx`)

| Control | Action | Backend | Persisted | Status |
| --- | --- | --- | --- | --- |
| Intake selector | Choose intake | — | — | Rendered |
| Export preview | Validation, duplicates, repeats | `POST /exports/preview` | Read-only | API-verified (2 completed students) |
| Generate export | Encrypted CSV + audit | `POST /exports` | Yes + checksum | API-verified |
| History table + download | List and download | `GET /exports`, `/exports/:id/file` | Audit entry | API-verified (569-byte CSV with BOM) |
| Mapping note | Version and caveat | `GET /settings` | — | Rendered |

## Accounts (`src/app/Users.jsx`)

| Control | Action | Backend | Persisted | Status |
| --- | --- | --- | --- | --- |
| Create staff account | Admin/Management account with temp password | `POST /users` | Yes + audit | API-verified |
| Reset password | New temp password, sessions revoked | `POST /users/:id/reset-password` | Yes + audit | Not exercised |
| Disable / reactivate | Status change, sessions revoked | `PATCH /users/:id` | Yes + audit | API-verified (disable) |
| Agency users table | Read-only list | `GET /users` | — | Rendered |

## Settings (`src/app/Settings.jsx`)

| Control | Action | Backend | Persisted | Status |
| --- | --- | --- | --- | --- |
| Reason field | Required for every save | client guard | — | Rendered |
| Save institution / eligibility / payments / scholarship / documents / export mapping | Full-object update | `PUT /settings/:key` | Yes + audit with reason | API-verified (eligibility); same handler for all keys; non-admin gets 403 |
| Age rule and restricted countries | Controls eligibility | workflow reads settings | Yes | API-verified (rule enforced in unit suite) |

## Audit (`src/app/Audit.jsx`)

| Control | Action | Backend | Persisted | Status |
| --- | --- | --- | --- | --- |
| Filter by query/action/entity | Server-side filter | `GET /audit` | Read-only | Rendered; API filters exist |
| Pagination | page/pageSize | query params | Read-only | Not exercised |
| Hash columns | Chain visible | same | Append-only (triggers) | API-verified (hash + prevHash present) |

## Account (`src/app/Account.jsx`) and Guide (`src/app/Guide.jsx`)

| Control | Action | Backend | Status |
| --- | --- | --- | --- |
| Profile details | Read own account | `GET /auth/me` | Rendered |
| Password / MFA buttons | As global shell | `POST /auth/*` | Not exercised |
| Guide content | Institution, payments, scholarship, age rule, fees | `GET /meta` | Rendered; values come from settings |
| Contact links | `mailto:`, website | external | Rendered (no network call until clicked) |

## Placeholders removed or never present

- No hardcoded counters: dashboards and tables read the API.
- The old demo JSON store, modal-only "recruitment request" portal and static arrays were deleted.
- No button performs an action without a request, except navigation, filters, modal open/close and copy/print.
