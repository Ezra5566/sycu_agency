# Report C — Deployment and External Accessibility

Final audit: 2026-12-28. Step-by-step server instructions are in [DEPLOYMENT-NEXT-STEPS.md](DEPLOYMENT-NEXT-STEPS.md). This report records what the deployment files support and what is still blocked.

## Prepared and verified

- Stack separation: base Compose uses `${SYCU_STACK_NAME:-sycu-agency}` for the project, container names, network and volumes. Ports are `127.0.0.1:${SYCU_DB_PORT:-5440}` for PostgreSQL and `127.0.0.1:${SYCU_WEB_PORT:-5283}` for the base web service. The API has no published port.
- An isolated stack `sycu-agency-audit` ran on ports 5442 (database loopback) and 5285 (web loopback) with the `compose.agency-lv.yaml` overlay and a temporary host document directory. Database, API, worker and web were healthy. The worker ran maintenance sweeps and stayed up after restarts. The audit stack was removed afterwards.
- PostgreSQL connectivity: API health reported `database: postgresql`. Migrations 001–007 applied cleanly on a new database.
- Production files are present and validated:
  - `compose.prod.yaml` sets `SYCU_SECURE=1`, `SYCU_DEMO=0`, `SYCU_LOGIN_HINTS=0`, `SYCU_PUBLIC_URL=https://${SYCU_DOMAIN}`, publishes ports 80 and 443 on Caddy, and keeps the database on loopback only.
  - `Caddyfile.prod` enables automatic HTTPS for `${SYCU_DOMAIN}` and sets proxy timeouts to 620s for large uploads.
  - `compose.agency-lv.yaml` mounts `${SYCU_STORAGE_ROOT}` at `/app/var/documents` for API and worker, replacing the named volume. The directory must exist and be writable by container uid 1000.
  - `.env.production.example` now contains `SYCU_STORAGE_ROOT` and is no longer ignored by Git.
  - `scripts/backup.js` archives the host directory when `SYCU_STORAGE_ROOT` is set, so backups of an `agency-lv` deployment contain the real documents. `scripts/restore-check.js` checks that restored documents decrypt and match the expected minimum count.
- Clean first-use and workflow verification are in Report D and Report B.
- CI workflow exists at `.github/workflows/ci.yml`. It runs on pushes to `release/production-candidate` on GitHub-hosted runners. Jobs cover dependency installation, backend tests, frontend build, PostgreSQL integration tests against an isolated service database, admissions E2E against that test database, Docker Compose build, clean database initialization, and backup/restore verification. Check the Actions run for the current commit for job results.

## Deployment summary

1. Run read-only preflight checks on the Ubuntu server, including Docker Compose version, existing projects/volumes/ports, free disk, and the backup destination.
2. Confirm `agency-lv` has a filesystem and is mounted. Stop if not ready; formatting and mounting need approval.
3. Commit and push the release candidate to `release/production-candidate`, wait for CI, and check out the exact commit in `/opt/sycu-agency`. Do not merge into `main` yet. Do not deploy old commit `52e6888` alone.
4. Create `.env.production` from `.env.production.example` with real values, create `secrets/storage.key` for a new instance, and create the documents directory on `agency-lv` for uid 1000.
5. Validate with `docker compose -f compose.yaml -f compose.prod.yaml -f compose.agency-lv.yaml --env-file .env.production config -q`.
6. Start only the database, run the `init` service once on the empty database, check the clean counts and exit code 0. Never run `init` on a populated business database.
7. Start the full stack with `up -d --build`. Check all services, API internal health, worker logs, and tag images for rollback.
8. Verify the public domain, TLS, login, submission, document upload/download, and database privacy from a network outside mainland China.
9. Configure the verified payment account, institution data, approved academic data, quotas, and approved notice/template files.
10. Configure `.env.backup`, install and test the systemd backup timer, verify the off-host copy, and run `restore-check.js`.

Full commands and expected output are in `DEPLOYMENT-NEXT-STEPS.md`.

## External accessibility: status and requirements

Status: **NOT VERIFIED / BLOCKED**. No university server, public DNS name, or `agency-lv` path is available in this workspace. No tunnel or proxy was created.

### Where the components run

| Component | Location | Reachability |
| --- | --- | --- |
| Frontend | `web` container (Caddy), static files in `/srv` | Public HTTPS on ports 80/443 |
| API | `api` container, port 5190 | Not published; Caddy forwards same-origin `/api/*` to `api:5190` on the private Compose network |
| PostgreSQL | `db` container | Private Compose network `db:5432`; host loopback `127.0.0.1:${SYCU_DB_PORT}` only for admin tools and backups. Never public |
| Documents | `SYCU_STORAGE_ROOT` host directory on `agency-lv` | Mounted at `/app/var/documents` in `api` and `worker` |
| Worker | `worker` container | Private Compose network only |

The frontend reaches the API through `https://<SYCU_DOMAIN>/api/*` (same origin, no CORS). The API reaches PostgreSQL through `DATABASE_URL` with host `db` on the private Compose network.

### Which arrangement the existing configuration supports

The existing files support a **single-host full stack** on a host with a public HTTPS address: Caddy handles ports 80/443, serves the frontend, obtains TLS certificates, and proxies `/api` to the API container. PostgreSQL stays private.

The existing files do **not** support moving only the frontend/API outside mainland China while leaving PostgreSQL on the school server. The API is not published, there is no CORS setup, and sessions are same-origin. If the school server does not have a reliable network path from outside mainland China, university IT must approve one of these:

1. A host outside mainland China running the whole stack, including PostgreSQL and documents.
2. An approved public reverse proxy or relay outside mainland China forwarding HTTPS to the school server's Caddy. PostgreSQL stays on the school server. This relay needs an approved design and is not in the repository.
3. An approved university network path that gives the server a stable public address reachable from outside mainland China.

Do not expose PostgreSQL publicly. Do not add an unapproved tunnel, proxy, or hosting service.

### Approvals still needed

- Target server access and confirmation of the deployment user.
- Confirmed `agency-lv` mount point and permission to use a documents directory owned by uid 1000.
- A public DNS name pointing to the approved public entrance address.
- Inbound TCP 80 and 443 from the public internet, plus outbound ACME for Caddy automatic HTTPS, or an approved certificate arrangement.
- A working network path from outside mainland China, or an approved proxy/host arrangement as above.
- Real email provider credentials (admin-provided China-based account, including reset/deactivation details) and an international delivery test.
- Verified institutional payment account details.
- Approved official notice files and templates.
- Off-host backup destination mounted on the server.

### Acceptance checks after go-live (from outside mainland China)

- Open `https://<SYCU_DOMAIN>/` from an external network and sign in as the administrator.
- `curl -fsS https://<SYCU_DOMAIN>/api/health` returns `ok: true`, `database: postgresql`, and the expected `emailProvider`.
- Check the TLS certificate chain and HTTP-to-HTTPS redirect.
- Submit a test application, upload and download a ~100 MiB video, and download a notice.
- Request a password reset and confirm the email arrives. If the China-based mail account cannot deliver outside China, confirm that the administrator can reset passwords and disable accounts in Accounts.
- From another host, confirm ports 5432/5440 and 5190 are not reachable.
