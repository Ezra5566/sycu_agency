# SYCU Agency Portal — Deployment Next Steps

Date: 2026-12-28

This guide is for the existing university Ubuntu server. Run commands in the order given. Each command says where to run it, what it does, and what success looks like.

Read-only checks do not change the server. Commands marked **CHANGE** change the server. Commands with `<...>` contain values that you must supply. Never put passwords, keys, or tokens in Git, chat, or the release reports.

## 1. Final audit verdict and release

**Verdict: READY WITH EXTERNAL CONFIGURATION PENDING**

The code, migrations, clean first-use procedure, worker, 100 MiB video upload, backup, and restore drill passed in an isolated environment. The school deployment, real email delivery, live TLS, and external access from outside mainland China were not verified. GitHub Actions results for the release candidate are reported by the run on the repository Actions page.

**Release candidate**

- Branch: `release/production-candidate`. Not merged into `main`.
- The GitHub Actions workflow runs automatically on pushes to this branch. Use the commit SHA and job results from the Actions run for the release commit.
- The operational stack was not used for tests and was not restarted. Its data was not changed.

Audit checks that passed on an isolated Compose project (`sycu-agency-audit`, port 5442 for the database and port 5285 for web, with a separate host document directory):

| Check | Result |
| --- | --- |
| `npm test` | 9/9 passed |
| `npm run build` | Passed, 60 modules |
| PostgreSQL tests (`node --test server/tests/postgres.test.js`) | 6/6 passed |
| Admissions E2E (`node scripts/e2e-admissions.js`) | 79/79 passed |
| Clean init, first run and second run; guard on populated database | Passed; guard exited 2 |
| Admin forced password change on clean instance | Passed; payment account unconfigured |
| 100 MiB (104,857,600 bytes) MP4 upload through Caddy and download | SHA-256 matched before and after restart |
| Worker contract sweep on PostgreSQL after restart | Agency set to `EXPIRED`; one notification; no duplicate |
| Notice upload without signed file | 409 `official_template_required` |
| Headless Chrome checks of login reset, upload screen, staff notice screen | 4/4 passed |
| Backup with host document directory, retention, off-site copy | Passed; 118 MB document archive |
| Restore check and full restore into a scratch database | `ok: true`; restored 100 MiB video downloaded with matching SHA-256 |
| Compose config and Caddy config validation | Base, production, and `agency-lv` overlays valid; base and production Caddy valid |

Not verified in this audit: school server deployment, real SMTP/webhook delivery, real DNS/TLS on a public domain, external network access from outside mainland China, real `agency-lv` mount, installed systemd timer, and background operation of the systemd timer.

See also `docs/release/README.md` and Reports A–E in this folder.

## 2. Prerequisites and required institutional inputs

Run the checks in this table before you change the server.

| Requirement | Expected | If missing |
| --- | --- | --- |
| Ubuntu server access | SSH login as an administrator user | Stop; get server access |
| Docker Engine and Compose plugin | Docker running; Docker Compose v2.24 or later (verified with v5.8.1; `!override` needs a recent Compose) | Stop; ask IT to install or upgrade Docker Compose |
| Tools on server | `git`, `rsync` or `scp`, `openssl`, `curl`, `sudo` | Install with approval |
| Existing Docker workloads | Known list of projects, volumes, networks, and listeners | Check in section 3 |
| `agency-lv` | 150 GB logical volume in `ubuntu-vg`, with a filesystem, mounted at an approved path, writable by uid 1000 | Stop at section 4; get approval |
| Public domain and DNS | `<SYCU_DOMAIN>` resolves to the public entrance address | Get DNS approval |
| Public ports | Inbound TCP 80 and 443 reach the Caddy container; outbound ACME if Caddy gets certificates | Get firewall/IT approval |
| External path | Users outside mainland China can reach the public address | Get approved path or approved proxy/host |
| Off-host backup mount | A second location mounted on the server at `<OFFSITE_MOUNT>` | Stop before enabling the timer |

Values you must supply. Do not use sample values from the repository.

| Input | Where it goes | Notes |
| --- | --- | --- |
| New stack name | `SYCU_STACK_NAME` in `.env.production` | Suggested example: `sycu-agency-prod`. Must not equal an existing Compose project name. |
| Database password | `POSTGRES_PASSWORD` in `.env.production` and `.env.backup` | Use `openssl rand -hex 24`. Keep it out of reports and Git. |
| Database name and user | `POSTGRES_DB=sycu_agency`, `POSTGRES_USER=sycu_agency` | Keep defaults for a clean instance. |
| Public hostname | `SYCU_DOMAIN` in `.env.production` | Example placeholder: `<SYCU_DOMAIN>`. |
| Public URL | `SYCU_PUBLIC_URL=https://<SYCU_DOMAIN>` | Must match `SYCU_DOMAIN`. |
| Initial administrator | `SYCU_INIT_ADMIN_EMAIL`, `SYCU_INIT_ADMIN_PASSWORD`; optional `SYCU_INIT_ADMIN_NAME` | Password must have at least 10 characters with letters and numbers. Use your own strong password. |
| Institution contact | `SYCU_INSTITUTION_EMAIL`, `SYCU_INSTITUTION_PHONE` | Approved admissions office contact. |
| Document storage path | `SYCU_STORAGE_ROOT=<MOUNT_POINT>/sycu-agency/documents` | Directory on `agency-lv`, owned by uid 1000. |
| Backup paths | `SYCU_BACKUP_ROOT`, `SYCU_BACKUP_KEEP`, `SYCU_BACKUP_OFFSITE` | Local backup folder, retention count (default 14), and mounted off-host folder. |
| SMTP or webhook credentials | `SYCU_EMAIL_PROVIDER` (`smtp` or `webhook`), `SMTP_URL`, `SYCU_EMAIL_FROM`, or `SYCU_EMAIL_WEBHOOK` | Admin gives the China-based mail account and password, including reset and deactivation instructions. Test delivery to users outside China. |
| Verified payment account | Admissions setup screen after first login | Fields: beneficiary, bank name, branch, account number, SWIFT, payment reference, finance contact, extra instructions, currencies. Never invent these values. |
| Approved official notice files and templates | Admissions setup / application notice upload | Staff upload signed PDF/JPEG/PNG files. Automatic notice generation stays disabled. |
| Approved academic and institution data | Admissions setup and Settings after first login | See the list below. |

Seeded values that need institutional approval before first use:

- `scripts/init-instance.js` seeds the settings from `server/brochure.js`: 5 majors (`CHINESE-1Y`, `CHINESE-BA`, `CHINESE-CS`, `CHINESE-AI`, `CHINESE-CE`), 15 document requirements (`01_APPLICATION_FORM` through `12_GUARDIAN_UNDERTAKING`), 1 intake (`2027-SPRING`, label `Spring 2027`, status `CLOSED`, opens `2026-10-26`, closes `2026-12-25`), fees, country policy, age eligibility rules, and workflow rules.
- The Spring 2027 intake is closed and its close date is already past on 2026-12-28. Confirm the real intake dates and open the intake with a reason in Admissions setup.
- No quotas are seeded. A country has zero seats until an administrator adds capacity for the intake and country.
- Institution defaults in `scripts/init-instance.js` include the name, Shenyang address, and website `https://www.shenyangcu.edu.cn`. Email and phone come from environment values. Review and correct all institution data in Settings.
- `FEES.tuition` contains an unused `CHINESE-0.5Y` tier and an `UNDERGRADUATE` tier. Confirm the fee table before use.
- `studentNumber.pattern` is marked as a proposal (`SYCU-{year}-{seq:6}`). Confirm it with the registrar before the first export.
- `exportMapping` is marked for the SYCUMAIN importer. Confirm columns and version with the SYCUMAIN owner.
- Document limits: normal uploads 16 MiB; requirement `09_SELF_INTRO_VIDEO` allows 100 MiB (102400 KB); raw request limit is 110 MiB (`SYCU_MAX_UPLOAD_BODY`). Confirm these limits.
- Payment account is seeded with `configured: false` and empty bank fields. Automatic notice generation is disabled.

Workflows that stay unavailable until the input is supplied:

| Missing input | Effect |
| --- | --- |
| Payment account details | Payment requests return 409 `payment_account_missing`. Agencies do not see bank details. |
| Real email provider | Password reset links and notification emails are not delivered through a real provider. The `log` provider writes only to `var/outbox.log`. Admin can reset passwords in Accounts. |
| Approved signed notice files | Staff can still upload a signed notice file. Automatic generation returns 409 `official_template_required`. |
| Public DNS/TLS and external path | Users cannot reach the portal from outside the network. |
| `agency-lv` directory | Do not start with the storage overlay; stop at section 4. |
| Off-host backup mount | Backups stay local only. The backup script prints a warning. |
| Approved academic data and quotas | Applicants can be blocked by closed intake, zero quota, wrong fees, or wrong eligibility rules. |

## 3. Read-only server preflight checks

Run these commands on the university Ubuntu server over SSH as `<SERVER_USER>`. They do not change the server.

```bash
hostnamectl
docker --version
docker compose version
systemctl is-active docker
df -h / /var/lib/docker
free -h
```

Expected: Ubuntu server responds; Docker is active; `docker compose version` shows v2.24 or later; `/var/lib/docker` has free space for images, database, documents, and backups. The 100 MiB upload is buffered in API memory, so leave normal memory headroom.

Check existing projects, ports, volumes, and networks. Replace `<STACK_NAME>` and `<DB_PORT>` with your planned values (suggested `<STACK_NAME>` example `sycu-agency-prod`; suggested `<DB_PORT>` example `5441` if 5440 is used).

```bash
docker compose ls
docker ps -a --format 'table {{.Names}}\t{{.Image}}\t{{.Ports}}\t{{.Status}}'
docker volume ls
docker network ls
sudo ss -ltnp | grep -E ':(80|443|<DB_PORT>)\b' || true
```

Expected:

- No Compose project named `<STACK_NAME>`.
- No container, volume, or network named `<STACK_NAME>-db`, `<STACK_NAME>-api`, `<STACK_NAME>-worker`, `<STACK_NAME>-web`, `<STACK_NAME>-pgdata`, `<STACK_NAME>-documents`, `<STACK_NAME>-internal`, `<STACK_NAME>_caddy_data`, or `<STACK_NAME>_caddy_config`.
- Ports 80 and 443 are free, or an approved plan exists for the public entrance.
- `<DB_PORT>` is free.

Stop if ports 80 or 443 are already used by another application or reverse proxy. Do not stop unrelated services. The production files publish Caddy on 80 and 443. A different reverse-proxy arrangement needs IT approval and a configuration change that is not in this release.

Read-only backup destination check:

```bash
df -h /var/backups
findmnt -T <OFFSITE_MOUNT>
```

Expected: `/var/backups` has space; `<OFFSITE_MOUNT>` is a mounted remote or separate filesystem. If `<OFFSITE_MOUNT>` is not mounted, stop before section 10. The backup script creates folders with `mkdir -p`; an unmounted path would look like a local copy.

Check firewall rules without changing them:

```bash
sudo ufw status verbose
```

Expected: TCP 80 and 443 will be allowed from the public internet by approved policy. Do not expose ports 5190 or 5432.

## 4. Storage and mount confirmation (`agency-lv`)

Run on the server as `<SERVER_USER>`. These commands are read-only.

```bash
sudo lvs -o lv_name,vg_name,lv_size,lv_attr,seg_count
sudo vgs
lsblk -o NAME,SIZE,FSTYPE,MOUNTPOINTS
sudo blkid /dev/ubuntu-vg/agency-lv
findmnt -S /dev/ubuntu-vg/agency-lv
grep -n 'agency-lv' /etc/fstab
```

Expected:

- Logical volume `agency-lv` exists in `ubuntu-vg` with size about `150.00g`.
- `FSTYPE` shows `ext4` or `xfs` (a supported filesystem).
- `findmnt` shows the volume mounted at an approved `<MOUNT_POINT>`.
- `df -h <MOUNT_POINT>` shows available space and a normal read-write mount.

**STOP condition:** If `agency-lv` is missing, has no filesystem, is not mounted, or is full, stop here. Do not run `mkfs`, `mount`, `lvcreate`, or edit `/etc/fstab` without approval. Ask the university IT owner to approve: (1) that the volume is empty or safe to format, (2) the filesystem type, (3) the mount point, and (4) the persistent mount entry. This guide does not format or resize the volume.

If the volume is ready, create the documents directory. **CHANGE — server:**

```bash
sudo install -d -o 1000 -g 1000 -m 750 <MOUNT_POINT>/sycu-agency/documents
stat -c '%u:%g %a %n' <MOUNT_POINT>/sycu-agency/documents
```

Expected: `1000:1000 750 <MOUNT_POINT>/sycu-agency/documents`. The API and worker containers run as uid 1000 (`node`). Do not use the existing stack's documents directory.

## 5. Release checkout and configuration

The release candidate is on the `release/production-candidate` branch. On your local workstation, confirm the branch and check for approved changes to push. Do not merge into `main` yet. This changes the remote branch; do it only after your approval.

```bash
cd <LOCAL_PROJECT_DIR>
git switch release/production-candidate
git status --short
git rev-parse HEAD
```

If there are approved changes, commit and push them, then record the new SHA:

```bash
git add -A
git commit -m "Release candidate update"
git push origin release/production-candidate
git rev-parse HEAD
```

Expected: branch `release/production-candidate`, a clean working tree after any approved changes are pushed, and a commit SHA. Record it as `<RELEASE_SHA>`. Open the GitHub Actions run for that exact SHA and wait for all jobs to pass. If CI fails, or you cannot access it, stop and fix it or record the failure; do not deploy a commit whose CI has not passed. Do not merge into `main` yet. Do not deploy the old commit `52e6888` alone; it does not contain this release.

On the server, get the release. **CHANGE — server:**

```bash
sudo install -d -o "$USER" -g "$(id -gn)" -m 755 /opt/sycu-agency
cd /opt/sycu-agency
git clone --branch release/production-candidate --single-branch https://github.com/Ezra5566/sycu_agency.git .
git checkout <RELEASE_SHA>
git rev-parse HEAD
```

Alternative if the server cannot reach GitHub: on the workstation run `git archive --format=tar.gz -o /tmp/sycu-agency-<RELEASE_SHA>.tgz <RELEASE_SHA>`, copy it to the server with `scp`, and extract it into an empty `/opt/sycu-agency`. Confirm the file `package.json` and `compose.prod.yaml` exist on the server.

Expected: `/opt/sycu-agency` contains `compose.yaml`, `compose.prod.yaml`, `compose.agency-lv.yaml`, `Caddyfile.prod`, `.env.production.example`, `scripts/init-instance.js`, `scripts/backup.js`, `scripts/restore-check.js`, `deploy/systemd/sycu-agency-backup.service`, and `deploy/systemd/sycu-agency-backup.timer`. If `/opt/sycu-agency` is not empty, stop and choose a clean deployment folder, then update the paths in the systemd units.

Create the production environment file. **CHANGE — server:**

```bash
cd /opt/sycu-agency
install -m 600 .env.production.example .env.production
nano .env.production
```

Fill these values in `.env.production`:

- `SYCU_STACK_NAME=<STACK_NAME>` (distinct from the existing stack)
- `POSTGRES_PASSWORD=<hex-password>` (use `openssl rand -hex 24` output)
- `SYCU_DOMAIN=<SYCU_DOMAIN>`
- `SYCU_PUBLIC_URL=https://<SYCU_DOMAIN>`
- `SYCU_INIT_ADMIN_EMAIL=<ADMIN_EMAIL>`
- `SYCU_INIT_ADMIN_PASSWORD=<STRONG_PASSWORD>`
- `SYCU_INSTITUTION_EMAIL=<INSTITUTION_EMAIL>`
- `SYCU_INSTITUTION_PHONE=<INSTITUTION_PHONE>`
- `SYCU_EMAIL_PROVIDER=smtp` and `SMTP_URL=<SMTP_URL>` and `SYCU_EMAIL_FROM=<APPROVED_SENDER>` (or set `SYCU_EMAIL_PROVIDER=webhook` and `SYCU_EMAIL_WEBHOOK=<URL>`)
- `SYCU_STORAGE_ROOT=<MOUNT_POINT>/sycu-agency/documents`
- `SYCU_BACKUP_ROOT=/var/backups/sycu-agency`
- `SYCU_BACKUP_KEEP=14`
- `SYCU_BACKUP_OFFSITE=<OFFSITE_MOUNT>/sycu-agency`

Keep `SYCU_DEMO=0`, `SYCU_LOGIN_HINTS=0`, and `SYCU_SECURE=1`. Do not put these values in Git or send them in chat.

Create the document encryption key for this clean instance. **CHANGE — server:**

```bash
cd /opt/sycu-agency
install -d -m 700 secrets
test -s secrets/storage.key || (umask 077 && openssl rand -hex 32 > secrets/storage.key)
chmod 600 secrets/storage.key
wc -c secrets/storage.key
```

Expected: `65` bytes (64 hex characters plus a newline). Do not print the key. If this instance already has encrypted documents, keep its original key; never generate a new key for existing data. Keep a secure copy of the key; the backup includes it.

Define a Compose helper for the rest of this session:

```bash
cd /opt/sycu-agency
dc() { docker compose -f compose.yaml -f compose.prod.yaml -f compose.agency-lv.yaml --env-file .env.production "$@"; }
```

Validate the configuration. Read-only:

```bash
dc config -q
echo "exit=$?"
stat -c '%a %n' .env.production secrets/storage.key
```

Expected: no output from `config -q`, `exit=0`, and modes `600` for both files. If `config -q` fails, check missing variables in `.env.production` and Compose version.

## 6. Clean database initialization and administrator setup

Use the separate Compose project, database, and documents directory. Do not point this at the existing operational database and do not copy the QA database.

Start only the database first. **CHANGE — server:**

```bash
dc up -d db
dc ps db
```

Expected: `db` is `Up` and `healthy`. If it is `starting`, wait and run `dc ps db` again. If `db` exits, check `dc logs db`.

Run the initializer once on the empty database. **CHANGE — server:**

```bash
dc --profile tools run --rm init
```

Expected: migrations `001_init.sql` through `007_student_request_dob.sql` apply, then JSON shows:

- `"ok": true`
- `"business": {"agencies": 0, "applications": 0, "students": 0}`
- `"counts": {"users": 1, "admins": 1, "majors": 5, "intakes": 1, "documentRequirements": 15, ...}` and zero business records
- `"admin": {"email": "<ADMIN_EMAIL>", "generatedPassword": null}` because you supplied a password

Exit code must be `0`. The JSON may also show the settings keys created. If you leave `SYCU_INIT_ADMIN_PASSWORD` empty, the initializer prints a generated temporary password once; store it securely and change it at first sign-in.

A second init run on the same clean database is safe and should show `"created"` lists empty and the same counts. Do not run init on a database with business records.

**STOP condition:** If init exits with code `2`, the database already contains agencies, applications, or students. Stop. Use a new empty database or a new stack. Do not set `SYCU_INIT_ALLOW_NONEMPTY=1` as a routine step.

If init rejects the password, set a password with at least 10 characters including letters and numbers, edit `.env.production`, and run the init command again on the still-clean database.

## 7. Application and worker startup

Run on the server. **CHANGE — server:**

```bash
dc up -d --build
dc ps
```

Expected: `db`, `api`, `worker`, and `web` are `Up` and `healthy`. Wait up to one minute and run `dc ps` again if needed.

Do not rely only on the `worker` health status. The worker health check only runs a simple Node command. Check the logs and database work:

```bash
dc logs --tail=50 api
dc logs --tail=50 worker
dc logs --tail=20 web
```

Expected:

- API logs show `SYCU agency API listening` and no repeated errors.
- Worker logs show `"Worker started"` and `"Maintenance sweep finished"` from the dedicated worker service.
- Web logs show Caddy started.

Check the API from inside its container. Read-only:

```bash
dc exec -T api curl -fsS http://127.0.0.1:5190/api/health
```

Expected JSON includes `"ok":true`, `"database":"postgresql"`, and `"emailProvider"` equal to `smtp` or `webhook`. If `emailProvider` is `log`, email delivery is not configured.

Tag the built images for rollback before later changes. **CHANGE — server:**

```bash
docker tag sycu-agency-api:local sycu-agency-api:release-<DATE>
docker tag sycu-agency-web:local sycu-agency-web:release-<DATE>
```

Sign in as the initial administrator at the public address in section 8. The portal forces a password change. If you do not have public access yet, finish the public checks first; the API is not published on the host.

## 8. Public address and external-access verification

### Where the components run

| Component | Location | Access path |
| --- | --- | --- |
| Frontend | `web` container (Caddy), static files in `/srv` | Public HTTPS on ports 80/443 through Caddy |
| API | `api` container, port 5190 | Not published. Caddy sends same-origin `/api/*` to `api:5190` over the private Compose network |
| Worker | `worker` container | Private Compose network only |
| PostgreSQL | `db` container | Private Compose network `db:5432`; published only on host loopback `127.0.0.1:<SYCU_DB_PORT>` for local admin and backup scripts. Never public |
| Documents | Host directory `SYCU_STORAGE_ROOT` on `agency-lv` | Mounted at `/app/var/documents` in `api` and `worker` |

The frontend reaches the API at `https://<SYCU_DOMAIN>/api/*`; Caddy reverse-proxies it to `api:5190`. The API reaches PostgreSQL through `DATABASE_URL` with host `db` on the private Compose network. The browser never talks to PostgreSQL.

### Which deployment arrangement the existing files support

The files support one full stack on one host, with Caddy as the only public service on ports 80 and 443 and automatic HTTPS for `SYCU_DOMAIN`. This keeps PostgreSQL private.

The files do not support splitting the frontend/API to another host while leaving PostgreSQL on the school server: the API is not published, has no CORS setup, and uses same-origin sessions. If the school server cannot be reached reliably from outside mainland China, university IT must approve one of these:

1. A different host outside mainland China with an approved public path, running the whole stack (frontend, API, worker, PostgreSQL, documents) there.
2. An approved public reverse proxy or relay outside mainland China that forwards HTTPS to this Caddy on the school server. The database stays on the school server. This relay is not part of the repository and needs an IT-approved design and certificate/DNS arrangement.
3. An approved university network path that gives this server a stable public address reachable from outside mainland China.

Do not add an unapproved tunnel, proxy, or hosting service. Do not publish PostgreSQL.

### Required approvals

- DNS record for `<SYCU_DOMAIN>` pointing to the approved public entry address.
- Inbound TCP 80 and 443 from the public internet.
- Permission for Caddy automatic HTTPS (ACME) and DNS/HTTP validation, or an approved certificate arrangement.
- Confirmed network path from outside mainland China.
- Firewall rule that keeps ports 5190 and 5432 private.

### Verification commands

Run these from a device on a network **outside mainland China** (not the university LAN and not a tunnel back into it). Replace `<SYCU_DOMAIN>` and `<PUBLIC_IP>`.

```bash
dig +short <SYCU_DOMAIN>
curl -fsS https://<SYCU_DOMAIN>/api/health
curl -sI https://<SYCU_DOMAIN>/
openssl s_client -connect <SYCU_DOMAIN>:443 -servername <SYCU_DOMAIN> </dev/null 2>/dev/null | openssl x509 -noout -issuer -dates
nc -vz <PUBLIC_IP> 5440
nc -vz <PUBLIC_IP> 5190
```

Expected:

- `dig` returns the approved public IP.
- `/api/health` returns JSON with `ok: true`, `database: "postgresql"`, and the expected `emailProvider`.
- `/` returns HTTP 200 after redirect to HTTPS.
- The certificate issuer and dates are valid.
- `nc` to ports 5440 and 5190 fails or times out. Those ports must not be reachable from the internet. Adjust 5440 if you chose another `<DB_PORT>`.

Then, on the same outside network:

1. Open `https://<SYCU_DOMAIN>/` in a browser and sign in as the administrator. Complete the forced password change.
2. Create or use a test agency, create an application, upload a small document, and download it.
3. Upload a video near 100 MiB, then download it and confirm the size.
4. Trigger a password reset and confirm the email arrives (if email is configured). If the China-based account cannot deliver outside China, record the failure and use the administrator password reset in Accounts.
5. Check the database port from another host again.

If the public address is not ready, or outside-China access fails, mark external access **unverified**. Stop and get the approvals above. Do not treat a local URL or a public DNS record alone as proof of international access.

## 9. First-use acceptance checklist

Run these checks on the new instance. Use real or clearly marked acceptance data, then remove any test records before business use (this audit does not add a delete workflow; use the normal application/agency workflow and keep audit records).

- [ ] Sign in as `<SYCU_INIT_ADMIN_EMAIL>` with the initial password. The portal forces a password change. After the change, the old password fails.
- [ ] `/api/meta` returns `demoAccounts: null`; the login page has no demo account box.
- [ ] Admissions setup shows payment account `configured: false`. Trying to create a payment request returns 409 `payment_account_missing`.
- [ ] Review institution name, address, website, email, and phone in Settings. Correct them if the initializer defaults are not approved.
- [ ] Review the 5 seeded majors, 15 document requirements, fee table, country policy, and age eligibility. Confirm them with the admissions office.
- [ ] Set the real intake dates and open the intake with a reason. Confirm the Spring 2027 intake starts closed with close date `2026-12-25`.
- [ ] Add country quotas for the intake. An applicant from a country with no quota is refused with no admission slot.
- [ ] Enter the verified payment account in Admissions setup. Create one payment request and confirm the agency sees the approved bank details only.
- [ ] Upload an approved template (if available). Confirm the agency can download published templates.
- [ ] Create a real agency with contract dates and one login account. The account must change its temporary password at first sign-in.
- [ ] Create an application as the agency. Submit it. Confirm an expired agency contract or closed intake is refused.
- [ ] Upload every required document, including a ~100 MiB MP4 for `09_SELF_INTRO_VIDEO`. Reject and replace one document and confirm version 2 is kept with the old version.
- [ ] Staff accepts documents and approves initial acceptance. Confirm the seat is reserved once.
- [ ] Staff uploads a signed pre-admission notice PDF. The "Generate from template" button is absent. A request without a file returns 409 `official_template_required`. The agency can preview/download the notice.
- [ ] Create the application fee payment request. Agency uploads proof. Proof alone does not confirm payment. Staff confirms payment manually; confirm rejection with a reason also works.
- [ ] Complete formal admission, admission notice, provincial review, JW202, arrival, and registration. For an undergraduate major, verify two JW202 stages and the first 1.5-year payment request after Stage 1.
- [ ] Decline an application while it holds a reserved seat. Confirm one reserved seat is released and a repeated decline does not release another.
- [ ] Check worker logs after a restart. Confirm `"Maintenance sweep finished"`. Expire a test agency contract and confirm the worker sets it to `EXPIRED` and notifies staff once.
- [ ] Test forgot-password with a real account and confirm delivery and one-time use. Test admin reset in Accounts as the fallback. Confirm disabled accounts cannot sign in.
- [ ] Run one backup and one restore check (section 10).

## 10. Backup scheduling, independent copy, and restoration verification

A database dump alone is not complete because documents are encrypted with `secrets/storage.key`. The backup includes the database dump, the encrypted documents directory tar, the key, and `manifest.json`. With `SYCU_STORAGE_ROOT` set, `scripts/backup.js` archives the host directory on `agency-lv`; without it, it archives the Docker named volume.

Create the backup environment file on the server. **CHANGE — server:**

```bash
cd /opt/sycu-agency
nano .env.backup
chmod 600 .env.backup
```

Use simple `KEY=VALUE` lines only. Do not add spaces, quotes, or shell characters to values. It must contain:

```text
SYCU_STACK_NAME=<STACK_NAME>
POSTGRES_USER=sycu_agency
POSTGRES_DB=sycu_agency
POSTGRES_PASSWORD=<same hex password as .env.production>
SYCU_STORAGE_ROOT=<MOUNT_POINT>/sycu-agency/documents
SYCU_STORAGE_KEY_FILE=secrets/storage.key
SYCU_BACKUP_ROOT=/var/backups/sycu-agency
SYCU_BACKUP_KEEP=14
SYCU_BACKUP_OFFSITE=<OFFSITE_MOUNT>/sycu-agency
```

`scripts/run-backup.sh` loads `.env.backup`. `scripts/backup.js` and `scripts/restore-check.js` also read `.env.backup` when present. The `POSTGRES_PASSWORD` in `.env.backup` must match `.env.production`.

Verify the off-host mount and create writable folders. **Read-only check first:**

```bash
findmnt -T <OFFSITE_MOUNT>
test -w <OFFSITE_MOUNT> && echo "offsite writable" || echo "STOP: offsite not writable"
```

Expected: `<OFFSITE_MOUNT>` is a mounted separate filesystem and is writable. If it is not mounted, stop. Do not let the script copy to an unmounted local path.

**CHANGE — server:**

```bash
sudo install -d -o "$USER" -g "$(id -gn)" -m 700 /var/backups/sycu-agency
sudo install -d -o "$USER" -g "$(id -gn)" -m 700 <OFFSITE_MOUNT>/sycu-agency
```

Run one manual backup and verify it. **CHANGE — server (creates backup copies):**

```bash
cd /opt/sycu-agency
./scripts/run-backup.sh
```

Expected: exit code 0; JSON manifest with `stack` equal to `<STACK_NAME>`, `database: "sycu_agency"`, `documentsSource.type: "host-directory"`, table counts, and `Off-host copy written to ...`. Check:

```bash
ls -lh /var/backups/sycu-agency/*/
ls -lh <OFFSITE_MOUNT>/sycu-agency/*/
```

Each backup folder must contain `database.dump`, `documents.tar.gz`, `storage.key` (mode 600), and `manifest.json`. Both local and off-host folders must contain the same timestamp folder.

Run the restore drill on the newest local backup and on the off-host copy. Read-only for the live database (it creates and drops a temporary scratch database):

```bash
cd /opt/sycu-agency
LATEST_LOCAL=$(ls -1dt /var/backups/sycu-agency/*/ | head -1)
LATEST_OFFSITE=$(ls -1dt <OFFSITE_MOUNT>/sycu-agency/*/ | head -1)
node scripts/restore-check.js "$LATEST_LOCAL"
node scripts/restore-check.js "$LATEST_OFFSITE"
```

Expected JSON: `"ok": true`, restored counts equal the manifest counts, `"documentsDecrypted"` is at least 1 when documents exist, and `"problems": []`. `restore-check.js` restores into a scratch database and decrypts up to five stored files; it does not change the live database or live documents.

Install the systemd timer. **CHANGE — server (system files):**

```bash
cd /opt/sycu-agency
sudo cp deploy/systemd/sycu-agency-backup.service deploy/systemd/sycu-agency-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now sycu-agency-backup.timer
systemctl list-timers --all | grep sycu-agency-backup
```

Expected: the timer is active and shows the next run around 02:30. The service unit uses `/opt/sycu-agency` and `.env.backup`; confirm those paths if you used a different folder.

Run the service once and verify it really ran. **CHANGE — server:**

```bash
sudo systemctl start sycu-agency-backup.service
systemctl status sycu-agency-backup.service --no-pager
sudo journalctl -u sycu-agency-backup.service -n 50 --no-pager
```

Expected: service result `success`; logs show the manifest and off-host copy; a new timestamp folder exists in both `/var/backups/sycu-agency` and `<OFFSITE_MOUNT>/sycu-agency`. Do not treat an enabled timer as proof; check the new folder timestamp and the service result. Retention keeps the newest `SYCU_BACKUP_KEEP` folders locally and never deletes off-host copies.

### Emergency full restoration (data-preserving, requires approval)

Do not run this as a routine step. It preserves the old database and old documents by restoring to new names. Get approval before you point the live service to restored data.

1. Verify the chosen backup with `node scripts/restore-check.js <BACKUP_DIR>`; require `"ok": true`.
2. Take a fresh manual backup of the current state with `./scripts/run-backup.sh`.
3. Stop the application processes: `dc stop api worker` (do not use `down -v`).
4. Create a new database in the existing database container: `dc exec -T db psql -U sycu_agency -d postgres -c "CREATE DATABASE sycu_agency_restored_<DATE>"`.
5. Copy the dump into the container and restore it to the new database: `docker cp <BACKUP_DIR>/database.dump <STACK_NAME>-db:/tmp/restore.dump`, then `dc exec -T -e PGPASSWORD="<POSTGRES_PASSWORD>" db pg_restore -U sycu_agency -d sycu_agency_restored_<DATE> --no-owner --no-privileges -1 /tmp/restore.dump`.
6. Extract documents to a new directory: `sudo install -d -o 1000 -g 1000 -m 750 <MOUNT_POINT>/sycu-agency/documents-restored-<DATE>`, then `sudo tar xzf <BACKUP_DIR>/documents.tar.gz -C <MOUNT_POINT>/sycu-agency/documents-restored-<DATE>`.
7. Ensure `secrets/storage.key` contains the key from the backup (`storage.key`). If the original key file is lost, restore only the backup key with mode 600; never regenerate a key for existing encrypted files.
8. Edit `.env.production` to point `POSTGRES_DB` to `sycu_agency_restored_<DATE>` and `SYCU_STORAGE_ROOT` to the new directory. Keep the old database and old document directory intact.
9. Start `dc up -d api worker web`; check health, logs, sign in, and open a document. Keep old data until approval to retire it.

## 11. Rollback procedure that preserves data

Before changing a running release, record the current release SHA, tag the images, and copy the environment file. **CHANGE — server:**

```bash
cd /opt/sycu-agency
git rev-parse HEAD > /tmp/sycu-current-release.txt
docker tag sycu-agency-api:local sycu-agency-api:rollback-<DATE>
docker tag sycu-agency-web:local sycu-agency-web:rollback-<DATE>
cp -p .env.production .env.production.bak-<DATE>
./scripts/run-backup.sh
```

Roll back the application code only if needed. This release adds no new migration; migrations `001`–`007` are unchanged, so the database schema stays compatible.

```bash
cd /opt/sycu-agency
dc stop api worker web
git checkout <PREVIOUS_RELEASE_SHA>
dc up -d --build api worker web
dc ps
dc logs --tail=50 api
dc logs --tail=50 worker
```

Then open the portal and check sign-in, an application, and a document. For the first deployment there is no previous approved release; to roll back, stop the new stack with `dc stop` and keep its volumes and `SYCU_STORAGE_ROOT` directory intact. Do not run `docker compose down -v`. Do not delete `<STACK_NAME>-pgdata`, `<STACK_NAME>-documents`, `secrets/storage.key`, or `<MOUNT_POINT>/sycu-agency/documents`.

If a later release adds a migration and you must go back, restore the matching backup only after approval, using the data-preserving emergency procedure in section 10. Do not edit the live database by hand.

## 12. Stop conditions and troubleshooting

Stop and get approval instead of guessing when a stop condition occurs.

| Symptom | Check | Action |
| --- | --- | --- |
| `agency-lv` missing, unformatted, unmounted, or full | Section 4 commands | Stop. Get IT approval for filesystem, mount point, and mount entry. Do not format or mount without approval. |
| Ports 80/443 already used | `sudo ss -ltnp \| grep -E ':(80\|443)\b'` | Stop. Do not stop other applications. Get an approved public entrance design. |
| Stack, volume, network, or port conflict | Section 3 commands | Choose a new `<STACK_NAME>` and `<DB_PORT>`, or stop. |
| `dc config -q` fails | Run again without `-q` to see the message | Fill missing `.env.production` variables or upgrade Docker Compose to v2.24+. |
| Init exits `2` | Output says "already contains business records" | Stop. Use a new empty database or new stack. Do not set `SYCU_INIT_ALLOW_NONEMPTY=1` routinely. |
| Init rejects password | It prints the password rule | Use at least 10 characters with letters and numbers; rerun init on the still-clean database. |
| API unhealthy | `dc logs --tail=100 api`, `dc ps` | Check `POSTGRES_PASSWORD`, database health, `secrets/storage.key` (mode 600), and `SYCU_STORAGE_ROOT` permissions. |
| Web/TLS fails | `dc logs --tail=100 web` | Check DNS for `<SYCU_DOMAIN>`, inbound 80/443, no other listener, and outbound ACME. Get IT approval if the university requires a different certificate path. |
| Health shows `emailProvider: log` | `dc exec -T api curl -fsS http://127.0.0.1:5190/api/health` | Set `SYCU_EMAIL_PROVIDER=smtp` or `webhook` with credentials, then `dc up -d api worker`. `log` does not deliver mail. |
| Email reset does not arrive | `dc logs --tail=100 worker`; check outbox status | Confirm SMTP/webhook and the China-based account credentials from the admin. Test delivery outside China. If delivery fails, the administrator can reset passwords and disable accounts in Accounts. |
| Payment request returns 409 `payment_account_missing` | Admissions setup | Enter the verified institutional payment account. Never invent bank details. |
| Notice request returns 409 `official_template_required` | Application detail notice panel | Upload the signed official PDF/JPEG/PNG. Automatic generation is disabled until approved templates are installed and verified. |
| Upload returns 413 | Response JSON; `dc config` for `SYCU_MAX_UPLOAD_BODY` | Raw limit defaults to 110 MiB; requirement `09_SELF_INTRO_VIDEO` allows 100 MiB. Check the file size and Caddy 620s timeouts. Restart `api` after environment changes. |
| Worker does not process contracts or outbox | `dc logs --tail=100 worker`; check `jobs` and `outbox` tables | `dc ps` healthy is not proof; look for `"Worker started"` and `"Maintenance sweep finished"`. Restart `worker` with `dc restart worker` and check again. |
| Backup fails | Read `/tmp`/service journal output | Check `.env.backup` values, `SYCU_STACK_NAME` matches the running project, `POSTGRES_PASSWORD` matches, `SYCU_STORAGE_ROOT` exists, `secrets/storage.key` exists, and disk space. |
| Off-host copy warning | `findmnt -T <OFFSITE_MOUNT>` | Stop. Mount the approved destination. The script otherwise copies locally. |
| Restore check fails | JSON `problems` list | Do not restore over live data. Check file checksums, backup key, document archive, and the manifest; re-run a new backup. |
| PostgreSQL exposed publicly | `sudo ss -ltnp \| grep 5432`; external `nc` test | Stop. Only `127.0.0.1:<DB_PORT>` is allowed. Fix firewall exposure before continuing. |
| Contract expired / agency refused | Agency detail; worker logs | Renew the contract with a reason in the agency record. Expired contracts block submission; the worker sets `EXPIRED` and revokes sessions. |

Final reminder: external configuration is still pending. Do not tell users that the deployment, email delivery, CI, or international access is verified until the checks in sections 7, 8, 9, and 10 pass on the real server and from a real outside-China network.
