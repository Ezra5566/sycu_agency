# Platform comparison, PostgreSQL migration and Docker assessment

Phase 1B — 2026-12-14. Read-only inspection of `SYCUMAIN_V2`; nothing in it was changed or started.

## Side-by-side

| | SYCUMAIN V2 (reference) | SYCU Agency Admissions (this repo) |
| --- | --- | --- |
| Web | Next.js, container `school-portal-v2-web`, port 3101 | React 18 + Vite, dev process on 5183; static `dist/` served by the API |
| API | Python / FastAPI + SQLAlchemy, container `school-portal-v2-api`, port 8001 | Node 26 HTTP server, port 5190, no framework |
| Database | PostgreSQL 16 (`postgres:16-alpine`), host port 5435, volume `postgres_v2_data` | SQLite file via `node:sqlite`, `var/sycuagent.db` |
| Migrations | Alembic (`alembic upgrade head` at start) | One versioned migration table `schema_migrations`, currently version 1 |
| Object storage | Local volume `var/storage` (`STORAGE_BACKEND=local`) | Encrypted files under `var/documents` + `var/storage.key` |
| Background work | Worker behaviour inside the API (imports, notifications) | Timers in the API process: mail outbox, contract sweep |
| Malware scanning | `MALWARE_SCANNER` adapter (dev: `dev-clean`) | EICAR check, optional clamd, quarantine policy |
| Auth | Session cookie, activation links for migrated accounts | Bearer token or session cookie, scrypt, TOTP optional, forced password change |
| Containers | Yes: compose, 3 services, named volumes, health checks | No Dockerfile, no compose, Docker daemon not running on this machine |
| Demo data | `SEED_DEMO_DATA=true` | `SYCU_DEMO` (default on) |

The two systems share no network, database, volume, credentials or code. The Agency System is not reachable from SYCUMAIN and does not call it.

## PostgreSQL migration: assessment

**Recommendation: migrate, but as a bounded project after Phase 1B.** The code is small and the schema is portable; the barrier is not SQL, it is the synchronous call style.

### What must change

| Area | Current | Target | Effort |
| --- | --- | --- | --- |
| Driver | `node:sqlite` `DatabaseSync`, synchronous | `pg` Pool, asynchronous | Every query call site: **225 `db.prepare` usages** (api.js 129, workflow.js 36, db.js 26, index.js 21, auth.js 10, documents.js 4) |
| Transactions | `BEGIN IMMEDIATE` / `COMMIT` on one connection | `pool.connect()` + `BEGIN`/`COMMIT` on one client, `FOR UPDATE` for the last slot | 6 transaction blocks |
| Placeholders | `?` | `$1..$n` | All queries |
| Types | `TEXT` timestamps, `INTEGER` booleans, JSON in `TEXT` | `timestamptz`, `boolean`, `jsonb`, `uuid`, `bigserial` | Schema rewrite |
| Audit immutability | SQLite triggers abort UPDATE/DELETE | `BEFORE UPDATE/DELETE` trigger + restricted role | 1 migration |
| Counters | `counters` table, `INSERT ... ON CONFLICT` | `UPDATE ... RETURNING` in a transaction | Small |
| Search | `LOWER(col) LIKE ?` | `ILIKE` or `pg_trgm` | Small |
| Dates | `date('now','+60 days')` | `now() + interval '60 days'` | Small |
| Unique case-insensitive email | `COLLATE NOCASE` | `citext` or `lower(email)` unique index | Small |
| Tests | in-process server, temp directory | Postgres test database per run, truncate between tests | Medium |

### Staged plan (each step reversible; the SQLite file is never deleted)

1. **Freeze and snapshot.** Copy `var/sycuagent.db` and `var/documents`/`storage.key`; record row counts (see `ARCHITECTURE.md`).
2. **Add Postgres 16** in its own compose project (`sycu-agency`), database `sycu_agency`, user `sycu_agency`, password from `.env`, port 5440, volume `sycu_agency_pgdata`, network `sycu-agency-net`. Do not reuse SYCUMAIN's `school_portal_v2` database, port 5435, volumes or network.
3. **Write the schema as migration 2** for the target engine, with the same tables and constraints (20 tables listed in `ARCHITECTURE.md`).
4. **Port the data layer** behind the existing function names, so routes change only from `db.prepare(...).get()` to `await db.get(...)`. Keep one transaction helper that pins a client.
5. **Import the snapshot** with a one-off script; verify counts per table, audit hash chain, quotas (`reserved + consumed <= capacity`), unique passports and document checksums.
6. **Run the full suite** (workflow, access, E2E) against Postgres; fix behaviour differences, not assertions.
7. **Switch development**, then staging, then production. Keep SQLite read-only for one release as the fallback.

### Docker proposal (not built here)

The Docker daemon is off on this machine, so no image was built and no claim is made that this runs. A compose project for the port would look like this:

```yaml
name: sycu-agency           # never sycumain-v2
services:
  postgres:
    image: postgres:16-alpine
    environment: { POSTGRES_DB: sycu_agency, POSTGRES_USER: sycu_agency, POSTGRES_PASSWORD: ${DB_PASSWORD} }
    ports: ["127.0.0.1:5440:5432"]
    volumes: ["agency_pgdata:/var/lib/postgresql/data"]
    healthcheck: { test: ["CMD-SHELL", "pg_isready -U sycu_agency -d sycu_agency"], interval: 5s, retries: 10 }
  api:
    build: .
    environment:
      DATABASE_URL: postgresql://sycu_agency:${DB_PASSWORD}@postgres:5432/sycu_agency
      SYCU_SECURE: "1"
      SYCU_TRUST_PROXY: "1"
      SYCU_DEMO: "0"
      SYCU_STORAGE_KEY: ${SYCU_STORAGE_KEY}
    volumes: ["agency_docs:/app/var/documents"]
    depends_on: { postgres: { condition: service_healthy } }
    healthcheck: { test: ["CMD", "node", "scripts/healthcheck.js"], interval: 15s, retries: 3 }
  proxy:
    image: caddy:2-alpine
    ports: ["80:80", "443:443"]
    volumes: ["./deploy/Caddyfile:/etc/caddy/Caddyfile:ro", "agency_certs:/data"]
    depends_on: [api]
volumes: { agency_pgdata: {}, agency_docs: {}, agency_certs: {} }
```

Rules: separate compose project name, network, volumes, ports (5440/5200/443), `.env` file and database user. No `docker system prune`, no shared network, no shared volume. Backups: `pg_dump` from inside the database container plus a tar of the documents volume and the storage key.

### Why it is not done in Phase 1B

- The user priority in this phase was access and verification; the port rewrites every data-access call and both test suites, and I will not ship a half-ported data layer.
- Docker cannot run on this machine right now, so a container claim would be unverified.
- PostgreSQL 16 is installed here (Homebrew, port 5432) and already hosts other databases (`sycu_platform`, `sycu_agentic`). I did not create a database in that cluster to avoid coupling the Agency System to a server that other projects use.

Estimated effort: 8–12 focused days including data import, tests, restore drill and deployment documentation.

## Student data mapping to SYCUMAIN

Inspected contract: `SYCUMAIN_V2/apps/api/app/services/student_import.py` and `docs/data-migration.md`.

- Import endpoint: `POST /api/v1/students/import` (CSV, multipart), template `GET /api/v1/students/import/template`.
- Required columns: `student_id`, `first_name`, `last_name`, `email`.
- Template columns: the four above plus `preferred_name`, `date_of_birth`, `gender`, `nationality`, `phone`, `emergency_contact_name`, `emergency_contact_phone`.
- Identity: student number (`student_id`); duplicate detection on number and email; imported accounts are created **without a password** and activated by link.
- Dates: `YYYY-MM-DD` only. One bad row refuses the whole batch.

### Current export vs that contract

| SYCUMAIN column | Agency source | Status |
| --- | --- | --- |
| `student_id` | none | **Missing.** The Agency System has no student number; passport number is its identifier. |
| `first_name` | split of `full_name` | Present, but header is `Given Name` |
| `last_name` | split of `full_name` | Present, but header is `Family Name` |
| `email` | `students.email` | Present (header `Email`) |
| `date_of_birth` | `students.dob` | Present (header `Date of Birth`) |
| `gender` | `students.gender` | Present |
| `nationality` | `students.nationality` | Present |
| `phone` | `students.phone` | Present |
| `emergency_contact_*` | not collected | Missing, optional |
| passport | `students.passport_no` | **Not part of the SYCUMAIN template** |
| major / intake | `majorCode`, `intake` | Ignored by the import (placement is a separate service) |

**Conclusion: the generated CSV is not yet importable by SYCUMAIN.** It uses the Agency System's provisional mapping `SYCUMAIN-2026.1`; the real import requires a student number and the exact template headers. The mandate's warning applies: compatibility must not be claimed without the approved target schema.

Recommended fix (needs an institutional decision): add a `student_number` field to the application, assignable by Management at export time (batch prefix + sequence) and immutable afterwards, then map `student_id` from it, rename headers to the template, and keep passport number in an extra column that SYCUMAIN ignores. Alternative: SYCUMAIN adds a passport-keyed import variant — that changes SYCUMAIN and is out of scope here.

## Data model alignment

Present tables: `agencies`, `users`, `sessions`, `password_resets`, `intakes`, `majors`, `quotas`, `students`, `applications`, `application_events`, `documents`, `document_requirements`, `notices`, `notifications`, `outbox`, `exports`, `audit_log`, `settings`, `counters`, `schema_migrations`.

- Passport identity: `students.id` (UUID) is the technical key; `(passport_normalized, passport_country)` is unique; the issued spelling is kept in `passport_no`.
- Contracts live on `agencies` (start, end, status, suspension reason) and every change is in `audit_log`; there is no separate contract history table.
- Documents: `documents` rows are versions (`version`, `supersedes_id`, `sha256`, `scan_status`, `reviewed_by`); accepted versions are never deleted.
- Decisions: application status plus `application_events` (actor, role, from, to, note) and `audit_log`.
- Migration export: `exports` records actor, intake, student IDs, mapping version, checksum, encrypted file.

Not modelled yet: emergency contacts, separate students for the same passport after renewal (handled as an amendment on the same student), scholarships per student (only institution policy text), payments (only instructions).
