# 6. Database and Data Integrity

## 6.1 Engine and configuration

- Production target: PostgreSQL 16.9 (`postgres:16.9-alpine`), database `sycu_agency`, user `sycu_agency`, data checksums on, `max_connections=100`, `shared_buffers=256MB`, loopback port 127.0.0.1:5440.
- `citext` extension for case-insensitive `users.email`.
- Booleans are `smallint` with `CHECK IN (0,1)`; JSON is `jsonb`; ids are text business ids plus integer identity for logs/queues.
- Legacy development DB: SQLite file `var/sycuagent.db` via `node:sqlite`, schema versions 1–7 maintained in `server/db.js` and `server/schema-v4.js`. Not used by Docker.

## 6.2 Schema overview (24 tables, live PostgreSQL)

| Table | Purpose | Key columns / constraints |
| --- | --- | --- |
| `settings` | Runtime configuration JSON | `key` PK, `value` jsonb, `updated_at`. Common keys: countryPolicy, documentRules, documents, eligibility, exportMapping, fees, institution, notifications, paymentAccount, payments, scholarship, workflow. |
| `agencies` | Recruitment agencies and contracts | `id` PK, `ref` UNIQUE, `status` ACTIVE/SUSPENDED/EXPIRED, `contract_start/end`, `suspended_by/at/reason` |
| `users` | All accounts | `email` citext UNIQUE, `role` ADMIN/MANAGEMENT/AGENCY/STUDENT, `agency_id` FK with role check, `password_hash`, `must_change_password`, `status`, `mfa_secret/enabled`, `failed_attempts`, `locked_until` |
| `sessions` | Bearer session tokens | `token_hash` PK, `user_id` FK CASCADE, `expires_at`, `revoked_at`, `ip`, `user_agent` |
| `password_resets` | Reset tokens | `token_hash` PK, `user_id` FK CASCADE, `expires_at`, `used_at` |
| `intakes` | Admission intakes | `code` UNIQUE, `label_en/zh`, `opens_on`/`closes_on`, `status` OPEN/CLOSED/ARCHIVED |
| `majors` | Programmes | `code` UNIQUE, `name_en/zh`, `school_en/zh`, `degree`, `years` numeric(4,1), `tuition`, `currency`, `language`, `status` |
| `quotas` | Seats per intake and country | `id` identity, UNIQUE `(intake_id, country)`, CHECK `reserved + consumed <= capacity`, `reserved >= 0`, `consumed >= 0` |
| `students` | Applicant identity and profile | UNIQUE `(passport_normalized, passport_country)`, UNIQUE `student_no`, `dob` date, `academic/family/education/declarations` jsonb, `passport_expiry`, `residence_country/since` |
| `applications` | One application per student | `ref` UNIQUE, `agency_id` FK NULL allowed (migration 006), `student_id`/`major_id`/`intake_id` FKs, `status`, timestamps, `eligibility_override`, JW202 stage timestamps, `provincial_status`, `arrival_*`, `registration_*` |
| `application_events` | Timeline | `application_id` FK CASCADE, actor, action, from/to status, note |
| `document_requirements` | Checklist definition | `code` UNIQUE, `required`, `condition`, `validity_months`, `min_width/height`, `max_kb`, `allowed_mimes`, `active`, `sequence`. The brochure seed adds 15 active rows; earlier seed rows are inactive. |
| `documents` | Uploaded/reviewed student files | `application_id` FK CASCADE, `kind` AGENCY/ISSUED/SYSTEM, `sha256`, `storage_key` UNIQUE, `status` QUARANTINED/PENDING_REVIEW/ACCEPTED/REJECTED/SUPERSEDED, `scan_status`, `version`, `supersedes` FK, `review_*`, comments, `issued_on`, `validation` |
| `notices` | Issued official documents | `application_id` FK, `type` PRE_ADMISSION/ADMISSION/VISA_SUPPORT, UNIQUE `(application_id, type, version)`, `stage`, `issue_date`, `expires_on`, `status`, `storage_key`, `sha256`, `snapshot` |
| `payment_requests` | Payment obligations | `application_id` FK CASCADE, `kind`, `amount >= 0`, `currency`, `status` REQUESTED/PROOF_SUBMITTED/CONFIRMED/REJECTED/CANCELLED, `fee_snapshot`, `instructions_snapshot`, confirm fields |
| `payment_submissions` | Proof files | `payment_request_id` FK CASCADE, file metadata, `reference`, `paid_on`, `amount`, `status` SUBMITTED/CONFIRMED/REJECTED |
| `templates` | Downloadable institution forms | `title_en/zh`, `category`, file metadata, `storage_key`, `version`, `published` |
| `student_requests` | Public self-applications | `ref` UNIQUE, contact, `dob`, `major_id`, `intake_id`, `status` PENDING/ACCEPTED/DECLINED, `user_id`, `application_id` |
| `audit_log` | Append-only audit + hash chain | identity id, actor fields, action, entity, summary, reason, request_id, `prev_hash`, `hash`; PG triggers reject UPDATE/DELETE |
| `notifications` | In-app notifications | `audience` STAFF/AGENCY/STUDENT, `agency_id`/`user_id`, `type`, `title`, `body`, `read`, `created_at` |
| `outbox` | Email queue | `to_email`, `subject`, `body`, `status` QUEUED/SENDING/SENT/FAILED, `attempts`, `next_attempt_at`, `locked_at/by`, `sent_at` |
| `jobs` | Scheduled job queue | `id` PK, `kind`, `payload`, `status` QUEUED/RUNNING/DONE/FAILED, `run_at`, attempts |
| `exports` | Generated SYCUMAIN CSV files | `intake_id`, actor, filename, `storage_key`, `sha256`, `mapping_version`, `student_ids` (JSON text), notes |
| `counters` | Monotonic sequences | `name` PK, `value` |
| `schema_migrations` | Applied SQL migration files | `version` PK, `name`, `applied_at` (created by `scripts/migrate.js`, not by a migration file) |

## 6.3 Relationships

```mermaid
erDiagram
  AGENCIES ||--o{ USERS : has
  AGENCIES ||--o{ APPLICATIONS : owns
  USERS ||--o{ SESSIONS : opens
  USERS ||--o{ PASSWORD_RESETS : requests
  USERS ||--o{ STUDENT_REQUESTS : linked
  STUDENTS ||--o{ APPLICATIONS : submits
  MAJORS ||--o{ APPLICATIONS : chosen
  INTAKES ||--o{ APPLICATIONS : chosen
  APPLICATIONS ||--o{ APPLICATION_EVENTS : records
  APPLICATIONS ||--o{ DOCUMENTS : stores
  APPLICATIONS ||--o{ NOTICES : issues
  APPLICATIONS ||--o{ PAYMENT_REQUESTS : bills
  PAYMENT_REQUESTS ||--o{ PAYMENT_SUBMISSIONS : proofs
  INTAKES ||--o{ QUOTAS : limits
  STUDENT_REQUESTS |o--o| APPLICATIONS : creates
```

Database-level foreign keys exist for the above except `student_requests.user_id`, `student_requests.application_id`, `notifications.user_id/agency_id`, `payment_submissions.application_id`, `exports.created_by`, `payment_requests.requested_by` and similar actor columns, which are plain text ids without FK constraints. Deleting an application cascades to events, documents rows, payment requests, payment submissions (DB rows only — stored files would remain on disk and become orphaned; no delete endpoint exists today).

## 6.4 Migration history and current state

| File | Applied (UTC) | Notes |
| --- | --- | --- |
| 001_init.sql | 2026-12-14 03:56 | Core schema, audit triggers |
| 002_export_mapping.sql | 2026-12-14 03:56 | Fix export mapping to 4 columns |
| 003_admissions.sql | 2026-12-26 11:25 | Payments, templates, notice stages, arrival/registration, student profile columns, status remap |
| 004_major_years.sql | 2026-12-26 11:25 | `majors.years` numeric(4,1) |
| 005_capacity_by_country.sql | 2026-12-27 06:29 | Rebuild `quotas` per `(intake_id, country)` |
| 006_student_self_service.sql | 2026-12-27 07:17 | STUDENT role, nullable `applications.agency_id`, `student_requests`, STUDENT notifications |
| 007_student_request_dob.sql | 2026-12-28 06:55 | `student_requests.dob` |

State: all applied, none pending. Migration runner takes advisory lock 731100, applies each file in a transaction, records the file name. Migrations are never run on application start. SQLite development DB (`var/sycuagent.db`) is at schema version 6; version 7 is pending and will run on next legacy start.

## 6.5 Live data snapshot

A read-only snapshot of the operational database was taken during the assessment. Row counts, status breakdowns, storage counts, and other live operational data are intentionally omitted from this repository.

The snapshot found test rows and legacy reference data in the operational database. The related integrity limitations are listed in section 6.8.

## 6.6 Data lifecycle

1. **Public request:** `student_requests` PENDING (no account) → staff ACCEPT (creates `users` STUDENT, links `user_id`, emails temp password) or DECLINE (reason). ACCEPT is guarded by status check in a transaction with user creation.
2. **Agency/direct application:** `students` upsert by passport, `applications` DRAFT, event row, audit row. Submit requires complete data, open intake and window, active agency, eligibility, no other active application for passport, any quota > 0.
3. **Review/documents:** documents uploaded per active requirement with versions; SUPERSEDED keeps old rows/files. Status moves to `DOCUMENTS_ACCEPTED` only when every effective-required item is ACCEPTED.
4. **Seat:** `INITIAL_ACCEPTED` reserves one seat on the country quota under row lock; `ADMISSION_APPROVED` converts reserved → consumed; `DECLINED`/`WITHDRAWN` release reserved (bug: also attempted after consumption, see 6.8).
5. **Notices:** insert row with next version, store encrypted PDF, set `applications.pre_admission_notice_id`/`admission_notice_id`, transition status. Pre-admission default expiry = issue date + configured days (15).
6. **Payments:** request snapshots fee and account; proof file stored; staff confirm/reject; application fee proof/confirm drives `PAYMENT_SUBMITTED`/`PAYMENT_CONFIRMED`.
7. **JW202 → arrival → registration:** JW202 stages stored in notices and application timestamps; registration checklist keys from settings; `REGISTERED` stamps `completed_at`.
8. **Export:** candidates are `REGISTERED` for an intake; student number assigned once per student (`students.student_no` UNIQUE, nextCounter `studentNumber:intake:<id>`); CSV stored encrypted, `exports` row, audit, download audit.
9. **Lifecycle end:** no archive or purge process exists. `DECLINED`/`WITHDRAWN`/`REGISTERED` rows and files are retained indefinitely.

## 6.7 Document storage lifecycle

- Upload → validated → optional scan → encrypted write (`<uuid>.bin`) → DB row with SHA-256, size, version, storage key.
- Replacement: new file + new row; previous row set `SUPERSEDED`; both files remain.
- Generated notices/templates/exports/payment proofs use the same store and are never deleted.
- No retention policy, no orphan reaper, no virus rescan, no storage quota. Backup includes DB dump, tar of volume, and `storage.key`.

## 6.8 Known integrity limitations

1. **Quota over-release on decline after formal admission** (`server/workflow.js:81, 272-275, 525-526`): `RESERVED_STATUSES` includes statuses after `ADMISSION_APPROVED`; declining from `PROVINCIAL_REVIEW` decrements another student's `reserved`. `consumed` is never decremented on decline (by design), so available seats are overstated.
2. **Test rows in the operational database:** accepted documents with missing test files were present; QA/E2E agencies, applications and one QA major also existed. They distort counts and accepted-document traffic lights; opening those files returns 404.
3. **No transactions around notice/payment creation followed by status transition**, and around payment confirm writes; a failure between steps leaves status and evidence inconsistent (retry possible, but duplicate versions/events possible).
4. **Student numbers consumed on failed export** (assignment happens before validation).
5. **Agency `ref` generated from `COUNT(*)+1`** without lock; concurrent agency creation can collide (500) or reuse gaps.
6. **No FK on several reference columns** (noted in 6.3), so orphan references are possible if rows are deleted directly in SQL; the app itself has no delete endpoints.
7. **Audit chain verification function does not verify** (`verifyAuditChain()` only returns rows); actual check exists only in `postgres.test.js` (not scheduled).
8. **Audit log is append-only via trigger**, but there is no signature or external anchoring; a database superuser could drop the trigger.
9. **`students.dob` is `date` in PostgreSQL but text in SQLite**; API treats it as a `YYYY-MM-DD` string; date checks rely on string regex in several places.
10. **Files and DB can drift**: DB row exists but file absent → download 500/404; file exists but row absent (cleanup in SQL) → orphan on disk. Currently only the `test-` rows are drifted.

## 6.9 Expected behaviour when an operation fails halfway

| Operation | Halfway failure | Result |
| --- | --- | --- |
| Create application (agency or student profile) | Inside `tx()` | Full rollback, no partial student/application |
| Submit / transition | Inside `tx()` | Full rollback; status stays previous; audit not written |
| Document upload | File written before DB insert; if insert fails | Orphan encrypted file on disk, no DB row; no cleanup job |
| Document replacement | New row inserted, then old row marked SUPERSEDED | If failure between: two active versions possible (no transaction around both statements) |
| Issue notice | Notice inserted and file stored before transition | If transition fails: notice exists, status unchanged, retry creates v2 |
| Payment request | Payment inserted before transition to PAYMENT_REQUIRED | If transition fails: payment request exists while app still PRE_ADMISSION_ISSUED |
| Payment confirm | Submission update, request update, event, audit are separate | Partial confirmation possible on crash |
| Export | Student numbers committed first; export insert after validation | Numbers consumed even when export fails validation |
| Quota reserve/consume/release | Inside transition `tx()` | Rolled back with status change; safe except the release logic bug |

## 6.10 Backup and restoration

- `scripts/backup.js`: requires Docker Desktop and `.env` on the host; runs `pg_dump -Fc` in the DB container, tars the `sycu-agency-documents` named volume with an alpine container, copies `secrets/storage.key` (0600), writes `manifest.json` with counts and SHA-256. Default target `backups/<timestamp>` (gitignored).
- `scripts/restore-check.js <dir>`: verifies checksums, creates scratch DB `sycu_agency_restore_check` in the same container, restores with `pg_restore`, compares the 6 manifest counts, extracts the tar to temp, decrypts up to 5 files with the backed-up key, drops the scratch DB. It does not restore the live database or the live volume.
- `scripts/snapshot.js`: SQLite-only snapshot with `VACUUM INTO` + documents + key + manifest.
- Gaps: no scheduled backup, no off-host copy, no encryption of the backup itself (the key sits beside the encrypted files in the same backup dir), no tested full restore procedure into a live stack, no backup for `.env`/Docker secrets beyond the key. `scripts/backup.js` hardcodes `docker run alpine` image and host Docker; it will not work from inside a container or without Docker.
- Last recorded drill (2026-12-14, `docs/PHASE2-REPORT.md`): ok, counts matched, 5 documents decrypted. Not re-run now.
