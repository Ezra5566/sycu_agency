# Report D — Clean First-Use Instance

Final audit: 2026-12-28.

## Rule followed

The existing operational database was not reset, emptied, or overwritten. Verification used a separate Compose project (`sycu-agency-audit`), separate volumes, separate database names, and a separate host document directory. The operational data after verification was unchanged.

## Procedure

1. Use a new, empty PostgreSQL database in a separate Compose project. Do not point this at the operational database and do not copy the QA database.
2. Set values from `.env.production.example`: database password, stack name, `SYCU_DOMAIN`, `SYCU_PUBLIC_URL`, `SYCU_INIT_ADMIN_EMAIL`, `SYCU_INIT_ADMIN_PASSWORD`, institution email and phone, and `SYCU_STORAGE_ROOT` when using `agency-lv`.
3. Run the init service once:
   `docker compose -f compose.yaml -f compose.prod.yaml -f compose.agency-lv.yaml --env-file .env.production --profile tools run --rm init`
   The service runs `scripts/migrate.js` (migrations 001–007) and then `scripts/init-instance.js`.
4. Start the stack and sign in as the initial administrator. The portal forces a password change before other actions.

## What the initializer does

- Refuses to continue when `agencies`, `applications`, or `students` contains records. Exit code 2. An explicit override exists (`SYCU_INIT_ALLOW_NONEMPTY=1`) for adding missing reference data only; it is not a routine deployment option.
- Seeds reference data from `server/brochure.js`: 5 brochure majors, 15 document requirements, intake `2027-SPRING` (Spring 2027, status `CLOSED`, opens 2026-10-26, closes 2026-12-25), and the brochure settings.
- Seeds base settings when missing: institution, eligibility, country policy, fees, payment account (unconfigured), workflow, document rules, scholarship, document limits, export mapping, student numbering, notifications, and payments.
- Creates no agencies, no applications, no students, no documents, no payments, no notices, no quotas, no demo accounts, and no QA records.
- Creates one ADMIN account with `must_change_password = 1`. If an administrator already exists, it changes nothing.
- Is idempotent: a second run on the same clean instance creates no duplicates.

## Verified result on the isolated stack

First run on empty `sycu_agency_clean`:

- users 1, active admins 1
- majors 5, intakes 1, document requirements 15
- agencies 0, applications 0, students 0, documents 0, payment requests 0, notices 0
- 13 base settings created
- intake `2027-SPRING`: status `CLOSED`, closes 2026-12-25
- `paymentAccount.configured`: false
- `/api/meta`: `demoAccounts` is null

Second run:

- `created` lists empty; no new majors, requirements, settings, or admin.
- Counts stayed the same: users 1, admins 1, majors 5, intakes 1, requirements 15, business records 0.

Guard test:

- Ran the initializer against populated `sycu_agency_audit_test` (3 agencies, 11 applications, 11 students). It stopped with exit code 2 and reported the existing business records.

Administrator gate on the clean database:

- First sign-in required a password change.
- Before the change, `GET /api/applications` returned 403 `password_change_required`.
- After the change, the same request returned 200 with zero applications.
- `GET /api/admissions/config` showed `paymentAccount.configured: false` and no templates.
- On the test database with an unconfigured payment account, a payment request returned 409 `payment_account_missing`.

## Values that need institutional approval

These values come from `server/brochure.js` and `scripts/init-instance.js`. They are bundled release defaults, not new institutional decisions:

- 5 majors (`CHINESE-1Y`, `CHINESE-BA`, `CHINESE-CS`, `CHINESE-AI`, `CHINESE-CE`), tuition and years.
- 15 document requirements, including photo minimum 295 × 413 and 200 KB, video `09_SELF_INTRO_VIDEO` 100 MiB, and six-month validity for medical, non-criminal, and financial documents.
- Intake `2027-SPRING`, closed with close date `2026-12-25`. On 2026-12-28 this date is past. Confirm the real intake and open it with a reason in Admissions setup.
- Fee table, application fee RMB 1,000, accommodation, insurance, scholarship amounts. `FEES.tuition` contains an unused `CHINESE-0.5Y` tier.
- Country policy lists (banned, suspended, China-resident-only) and age rules 18–30.
- Institution name, Shenyang address, website `https://www.shenyangcu.edu.cn`; email and phone from environment variables. Review in Settings.
- Student number pattern (`SYCU-{year}-{seq:6}`) is marked as a proposal; export mapping version and columns need confirmation with the SYCUMAIN owner.
- Payment account is unconfigured; no bank details are invented.
- No quotas are seeded. The admissions office must set capacity per country before applications can be submitted.

## Clean-instance notes

- Payment requests are blocked until the institution enters verified account details.
- Staff upload the signed official notice file. Automatic generation is blocked with 409 `official_template_required`.
- The Spring 2027 intake starts closed. An administrator opens it with a reason.
- An administrator must set quotas per country and confirm the institution data before real use.
- Step-by-step instructions and the full input list are in [DEPLOYMENT-NEXT-STEPS.md](DEPLOYMENT-NEXT-STEPS.md) sections 2, 6, and 9.
