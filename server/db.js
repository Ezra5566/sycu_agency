/* ------------------------------------------------------------------
   SYCU Agency Admissions System — database layer
   Node 22.5+ (node:sqlite, built in, no native deps)
   Data lives in var/sycuagent.db unless SYCU_DB_PATH is set.
------------------------------------------------------------------- */

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { PROGRAMMES, SCHOOLS, schoolById } from './catalogue.js'
import { hashPassword } from './passwords.js'
import { SQLITE_V4 } from './schema-v4.js'
import { ELIGIBILITY, PAYMENT_ACCOUNT, FEES, COUNTRY_POLICY, WORKFLOW_RULES, DOCUMENT_RULES } from './brochure.js'

const here = path.dirname(fileURLToPath(import.meta.url))
export const ROOT = path.join(here, '..')
export const VAR_DIR = process.env.SYCU_VAR_DIR || path.join(ROOT, 'var')
const DB_FILE = process.env.SYCU_DB_PATH || path.join(VAR_DIR, 'sycuagent.db')

fs.mkdirSync(VAR_DIR, { recursive: true })

export const db = new DatabaseSync(DB_FILE)
db.exec('PRAGMA journal_mode = WAL')
db.exec('PRAGMA foreign_keys = ON')
db.exec('PRAGMA busy_timeout = 5000')

export const now = () => new Date().toISOString()
export const uuid = () => crypto.randomUUID()

/* ------------------------------- migrations ------------------------------ */

const MIGRATIONS = [
  {
    version: 1,
    name: 'core schema',
    up: () => {
      db.exec(`
      CREATE TABLE settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE agencies (
        id TEXT PRIMARY KEY,
        ref TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        legal_name TEXT,
        country TEXT NOT NULL,
        city TEXT,
        address TEXT,
        phone TEXT,
        website TEXT,
        licence TEXT,
        contact_name TEXT,
        contact_email TEXT,
        contact_phone TEXT,
        contract_start TEXT,
        contract_end TEXT,
        status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','SUSPENDED','EXPIRED')),
        suspended_by TEXT,
        suspended_at TEXT,
        suspension_reason TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE COLLATE NOCASE,
        name TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('ADMIN','MANAGEMENT','AGENCY')),
        agency_id TEXT REFERENCES agencies(id),
        phone TEXT,
        password_hash TEXT NOT NULL,
        must_change_password INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','SUSPENDED','DISABLED')),
        mfa_secret TEXT,
        mfa_enabled INTEGER NOT NULL DEFAULT 0,
        failed_attempts INTEGER NOT NULL DEFAULT 0,
        locked_until TEXT,
        last_login_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        CHECK ((role = 'AGENCY' AND agency_id IS NOT NULL) OR (role <> 'AGENCY' AND agency_id IS NULL))
      );
      CREATE INDEX users_agency ON users(agency_id);

      CREATE TABLE sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        revoked_at TEXT,
        ip TEXT,
        user_agent TEXT
      );
      CREATE INDEX sessions_user ON sessions(user_id);

      CREATE TABLE password_resets (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        used_at TEXT
      );

      CREATE TABLE intakes (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        label_en TEXT NOT NULL,
        label_zh TEXT NOT NULL,
        opens_on TEXT,
        closes_on TEXT,
        status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','CLOSED','ARCHIVED'))
      );

      CREATE TABLE majors (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        name_en TEXT NOT NULL,
        name_zh TEXT NOT NULL,
        school_en TEXT NOT NULL,
        school_zh TEXT NOT NULL,
        degree TEXT NOT NULL DEFAULT 'Bachelor',
        years INTEGER NOT NULL DEFAULT 4,
        tuition INTEGER NOT NULL DEFAULT 0,
        currency TEXT NOT NULL DEFAULT 'CNY',
        language TEXT NOT NULL DEFAULT 'English',
        status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE quotas (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        intake_id TEXT NOT NULL REFERENCES intakes(id),
        major_id TEXT NOT NULL REFERENCES majors(id),
        country TEXT NOT NULL DEFAULT '*',
        capacity INTEGER NOT NULL CHECK (capacity >= 0),
        reserved INTEGER NOT NULL DEFAULT 0 CHECK (reserved >= 0),
        consumed INTEGER NOT NULL DEFAULT 0 CHECK (consumed >= 0),
        reason TEXT,
        updated_by TEXT,
        updated_at TEXT NOT NULL,
        UNIQUE (intake_id, major_id, country),
        CHECK (reserved + consumed <= capacity)
      );
      CREATE INDEX quotas_lookup ON quotas(intake_id, major_id, country);

      CREATE TABLE students (
        id TEXT PRIMARY KEY,
        passport_no TEXT NOT NULL,
        passport_normalized TEXT NOT NULL,
        passport_country TEXT NOT NULL,
        full_name TEXT NOT NULL,
        dob TEXT NOT NULL,
        nationality TEXT NOT NULL,
        gender TEXT,
        email TEXT,
        phone TEXT,
        address TEXT,
        academic TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (passport_normalized, passport_country)
      );

      CREATE TABLE applications (
        id TEXT PRIMARY KEY,
        ref TEXT NOT NULL UNIQUE,
        agency_id TEXT NOT NULL REFERENCES agencies(id),
        student_id TEXT NOT NULL REFERENCES students(id),
        major_id TEXT NOT NULL REFERENCES majors(id),
        intake_id TEXT NOT NULL REFERENCES intakes(id),
        status TEXT NOT NULL,
        created_by TEXT NOT NULL REFERENCES users(id),
        submitted_at TEXT,
        decided_at TEXT,
        decision_reason TEXT,
        info_request TEXT,
        pre_admission_notice_id TEXT,
        admission_notice_id TEXT,
        completed_at TEXT,
        withdrawn_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX applications_agency ON applications(agency_id, status);
      CREATE INDEX applications_queue ON applications(status, intake_id);
      CREATE INDEX applications_student ON applications(student_id);

      CREATE TABLE application_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        application_id TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
        at TEXT NOT NULL,
        actor_id TEXT,
        actor_name TEXT NOT NULL,
        actor_role TEXT NOT NULL,
        action TEXT NOT NULL,
        from_status TEXT,
        to_status TEXT,
        note TEXT
      );
      CREATE INDEX events_application ON application_events(application_id, id);

      CREATE TABLE document_requirements (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        label_en TEXT NOT NULL,
        label_zh TEXT NOT NULL,
        stage TEXT NOT NULL DEFAULT 'STAGE2' CHECK (stage IN ('STAGE1','STAGE2')),
        required INTEGER NOT NULL DEFAULT 1,
        applies_major TEXT,
        applies_country TEXT,
        active INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE documents (
        id TEXT PRIMARY KEY,
        application_id TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
        requirement_code TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('AGENCY','ISSUED','SYSTEM')),
        filename TEXT NOT NULL,
        mime TEXT NOT NULL,
        size INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        storage_key TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('QUARANTINED','PENDING_REVIEW','ACCEPTED','REJECTED','SUPERSEDED')),
        scan_status TEXT NOT NULL DEFAULT 'PENDING',
        version INTEGER NOT NULL DEFAULT 1,
        uploaded_by TEXT,
        uploaded_at TEXT NOT NULL,
        reviewed_by TEXT,
        reviewed_at TEXT,
        review_reason TEXT,
        supersedes TEXT REFERENCES documents(id)
      );
      CREATE INDEX documents_application ON documents(application_id, requirement_code);
      CREATE UNIQUE INDEX documents_storage ON documents(storage_key);

      CREATE TABLE notices (
        id TEXT PRIMARY KEY,
        application_id TEXT NOT NULL REFERENCES applications(id),
        type TEXT NOT NULL CHECK (type IN ('PRE_ADMISSION','ADMISSION','VISA_SUPPORT')),
        version INTEGER NOT NULL,
        filename TEXT NOT NULL,
        storage_key TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        issued_by TEXT NOT NULL,
        issued_at TEXT NOT NULL,
        snapshot TEXT,
        UNIQUE (application_id, type, version)
      );

      CREATE TABLE audit_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        at TEXT NOT NULL,
        actor_id TEXT,
        actor_name TEXT NOT NULL,
        actor_role TEXT NOT NULL,
        agency_id TEXT,
        action TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT,
        summary TEXT,
        reason TEXT,
        request_id TEXT,
        prev_hash TEXT,
        hash TEXT NOT NULL
      );
      CREATE INDEX audit_entity ON audit_log(entity_type, entity_id);
      CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_log
      BEGIN SELECT RAISE(ABORT, 'audit records cannot be modified'); END;
      CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_log
      BEGIN SELECT RAISE(ABORT, 'audit records cannot be deleted'); END;

      CREATE TABLE notifications (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT,
        agency_id TEXT,
        audience TEXT NOT NULL CHECK (audience IN ('STAFF','AGENCY')),
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT,
        entity_type TEXT,
        entity_id TEXT,
        read INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX notifications_scope ON notifications(audience, agency_id, read);

      CREATE TABLE outbox (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        to_email TEXT NOT NULL,
        subject TEXT NOT NULL,
        body TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED','SENT','FAILED')),
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        created_at TEXT NOT NULL,
        sent_at TEXT
      );

      CREATE TABLE exports (
        id TEXT PRIMARY KEY,
        intake_id TEXT NOT NULL REFERENCES intakes(id),
        created_by TEXT NOT NULL,
        created_by_name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        filename TEXT NOT NULL,
        storage_key TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        mapping_version TEXT NOT NULL,
        student_ids TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'GENERATED',
        notes TEXT
      );

      CREATE TABLE counters (
        name TEXT PRIMARY KEY,
        value INTEGER NOT NULL
      );
      `)
    },
  },
  {
    version: 2,
    name: 'worker queue, student number and export contract',
    up: () => {
      db.exec(`
      ALTER TABLE students ADD COLUMN student_no TEXT;
      ALTER TABLE students ADD COLUMN student_no_issued_at TEXT;
      CREATE UNIQUE INDEX IF NOT EXISTS students_number ON students(student_no) WHERE student_no IS NOT NULL;

      CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        payload TEXT,
        status TEXT NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED','RUNNING','DONE','FAILED')),
        attempts INTEGER NOT NULL DEFAULT 0,
        run_at TEXT NOT NULL,
        locked_at TEXT,
        locked_by TEXT,
        last_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        completed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS jobs_queue ON jobs(kind, status, run_at);

      CREATE TABLE outbox_v2 (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        to_email TEXT NOT NULL,
        subject TEXT NOT NULL,
        body TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED','SENDING','SENT','FAILED')),
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        next_attempt_at TEXT,
        locked_at TEXT,
        locked_by TEXT,
        created_at TEXT NOT NULL,
        sent_at TEXT
      );
      INSERT INTO outbox_v2 (id, to_email, subject, body, status, attempts, last_error, created_at, sent_at)
        SELECT id, to_email, subject, body, status, attempts, last_error, created_at, sent_at FROM outbox;
      DROP TABLE outbox;
      ALTER TABLE outbox_v2 RENAME TO outbox;
      CREATE INDEX IF NOT EXISTS outbox_queue ON outbox(status, id);
      `)
    },
  },
  {
    version: 3,
    name: 'export mapping matches the SYCUMAIN import template',
    up: () => {
      const mapping = JSON.stringify({
        version: 'SYCUMAIN-STUDENT-IMPORT-2026.1',
        columns: [
          { key: 'familyName', header: 'last_name' },
          { key: 'givenName', header: 'first_name' },
          { key: 'email', header: 'email' },
          { key: 'studentId', header: 'student_id' },
        ],
        note: 'Matches POST /api/v1/students/import: student_id, first_name, last_name, email. The importer does not accept passport fields.',
      })
      db.prepare('UPDATE settings SET value = ?, updated_at = ? WHERE key = ?').run(mapping, now(), 'exportMapping')
      db.prepare('INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)').run('studentNumber', JSON.stringify({
        enabled: true, pattern: 'SYCU-{year}-{seq:6}', scope: 'intake',
        note: 'Proposal: assign at export time, once per student, never reused. Confirm the format with the registrar before the first production import.',
      }), now())
    },
  },
  {
    version: 4,
    name: 'admissions workflow: payments, JW202 stages, arrival, registration, templates',
    up: () => {
      db.exec(SQLITE_V4)
    },
  },
  {
    version: 5,
    name: 'capacity by intake and country',
    up: () => {
      db.exec(`
      CREATE TABLE quotas_country (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        intake_id TEXT NOT NULL REFERENCES intakes(id),
        country TEXT NOT NULL DEFAULT '*',
        capacity INTEGER NOT NULL CHECK (capacity >= 0),
        reserved INTEGER NOT NULL DEFAULT 0 CHECK (reserved >= 0),
        consumed INTEGER NOT NULL DEFAULT 0 CHECK (consumed >= 0),
        reason TEXT,
        updated_by TEXT,
        updated_at TEXT NOT NULL,
        UNIQUE (intake_id, country),
        CHECK (reserved + consumed <= capacity)
      );
      INSERT INTO quotas_country (intake_id, country, capacity, reserved, consumed, reason, updated_by, updated_at)
        SELECT intake_id, country, COALESCE(SUM(capacity), 0), COALESCE(SUM(reserved), 0), COALESCE(SUM(consumed), 0),
          MAX(reason), MAX(updated_by), MAX(updated_at)
        FROM quotas GROUP BY intake_id, country;
      DROP TABLE quotas;
      ALTER TABLE quotas_country RENAME TO quotas;
      CREATE INDEX quotas_lookup ON quotas(intake_id, country);
      `)
    },
  },
  {
    version: 6,
    name: 'student self-application and student portal',
    up: () => {
      db.exec(`
      CREATE TABLE student_requests (
        id TEXT PRIMARY KEY,
        ref TEXT NOT NULL UNIQUE,
        full_name TEXT NOT NULL,
        email TEXT NOT NULL,
        phone TEXT,
        nationality TEXT,
        major_id TEXT,
        intake_id TEXT,
        highest_education TEXT,
        graduation_year TEXT,
        grade TEXT,
        english_level TEXT,
        motivation TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ACCEPTED','DECLINED')),
        decision_note TEXT,
        reviewed_by TEXT,
        reviewed_at TEXT,
        user_id TEXT,
        application_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX student_requests_email ON student_requests(email);
      CREATE INDEX student_requests_status ON student_requests(status, created_at);
      CREATE INDEX student_requests_user ON student_requests(user_id);

      CREATE TABLE users_new (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE COLLATE NOCASE,
        name TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('ADMIN','MANAGEMENT','AGENCY','STUDENT')),
        agency_id TEXT REFERENCES agencies(id),
        phone TEXT,
        password_hash TEXT NOT NULL,
        must_change_password INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','SUSPENDED','DISABLED')),
        mfa_secret TEXT,
        mfa_enabled INTEGER NOT NULL DEFAULT 0,
        failed_attempts INTEGER NOT NULL DEFAULT 0,
        locked_until TEXT,
        last_login_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        CHECK ((role = 'AGENCY' AND agency_id IS NOT NULL) OR (role <> 'AGENCY' AND agency_id IS NULL))
      );
      INSERT INTO users_new (id, email, name, role, agency_id, phone, password_hash, must_change_password, status, mfa_secret, mfa_enabled, failed_attempts, locked_until, last_login_at, created_at, updated_at)
        SELECT id, email, name, role, agency_id, phone, password_hash, must_change_password, status, mfa_secret, mfa_enabled, failed_attempts, locked_until, last_login_at, created_at, updated_at FROM users;
      DROP TABLE users;
      ALTER TABLE users_new RENAME TO users;
      CREATE INDEX users_agency ON users(agency_id);

      CREATE TABLE applications_new (
        id TEXT PRIMARY KEY,
        ref TEXT NOT NULL UNIQUE,
        agency_id TEXT REFERENCES agencies(id),
        student_id TEXT NOT NULL REFERENCES students(id),
        major_id TEXT NOT NULL REFERENCES majors(id),
        intake_id TEXT NOT NULL REFERENCES intakes(id),
        status TEXT NOT NULL,
        created_by TEXT NOT NULL REFERENCES users(id),
        submitted_at TEXT,
        decided_at TEXT,
        decision_reason TEXT,
        info_request TEXT,
        pre_admission_notice_id TEXT,
        admission_notice_id TEXT,
        completed_at TEXT,
        withdrawn_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        eligibility_override TEXT,
        provincial_status TEXT,
        provincial_at TEXT,
        jw202_stage1_issued_at TEXT,
        jw202_stage2_issued_at TEXT,
        arrival_expected_on TEXT,
        arrived_at TEXT,
        arrival_confirmed_by TEXT,
        arrival_note TEXT,
        registered_at TEXT,
        registration_completed_by TEXT,
        registration_note TEXT,
        registration_checklist TEXT
      );
      INSERT INTO applications_new (id, ref, agency_id, student_id, major_id, intake_id, status, created_by, submitted_at, decided_at, decision_reason, info_request, pre_admission_notice_id, admission_notice_id, completed_at, withdrawn_at, created_at, updated_at, eligibility_override, provincial_status, provincial_at, jw202_stage1_issued_at, jw202_stage2_issued_at, arrival_expected_on, arrived_at, arrival_confirmed_by, arrival_note, registered_at, registration_completed_by, registration_note, registration_checklist)
        SELECT id, ref, agency_id, student_id, major_id, intake_id, status, created_by, submitted_at, decided_at, decision_reason, info_request, pre_admission_notice_id, admission_notice_id, completed_at, withdrawn_at, created_at, updated_at, eligibility_override, provincial_status, provincial_at, jw202_stage1_issued_at, jw202_stage2_issued_at, arrival_expected_on, arrived_at, arrival_confirmed_by, arrival_note, registered_at, registration_completed_by, registration_note, registration_checklist FROM applications;
      DROP TABLE applications;
      ALTER TABLE applications_new RENAME TO applications;
      CREATE INDEX applications_agency ON applications(agency_id, status);
      CREATE INDEX applications_queue ON applications(status, intake_id);
      CREATE INDEX applications_student ON applications(student_id);

      CREATE TABLE notifications_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT,
        agency_id TEXT,
        audience TEXT NOT NULL CHECK (audience IN ('STAFF','AGENCY','STUDENT')),
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT,
        entity_type TEXT,
        entity_id TEXT,
        read INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      INSERT INTO notifications_new (id, user_id, agency_id, audience, type, title, body, entity_type, entity_id, read, created_at)
        SELECT id, user_id, agency_id, audience, type, title, body, entity_type, entity_id, read, created_at FROM notifications;
      DROP TABLE notifications;
      ALTER TABLE notifications_new RENAME TO notifications;
      CREATE INDEX notifications_scope ON notifications(audience, agency_id, read);
      CREATE INDEX notifications_user ON notifications(user_id, read);
      `)
    },
  },
  {
    version: 7,
    name: 'student request date of birth',
    up: () => {
      db.exec('ALTER TABLE student_requests ADD COLUMN dob TEXT')
    },
  },
]

function migrate() {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)`)
  const applied = new Set(db.prepare('SELECT version FROM schema_migrations').all().map((row) => row.version))
  /* Table rebuilds need foreign keys off. Foreign keys are verified again after
     every migration, before normal operation starts. */
  db.exec('PRAGMA foreign_keys = OFF')
  try {
    for (const migration of MIGRATIONS) {
      if (applied.has(migration.version)) continue
      db.exec('BEGIN IMMEDIATE')
      try {
        migration.up()
        db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(migration.version, migration.name, now())
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    }
  } finally {
    db.exec('PRAGMA foreign_keys = ON')
  }
  const broken = db.prepare('PRAGMA foreign_key_check').all()
  if (broken.length) {
    throw new Error(`Foreign key check failed after migration: ${JSON.stringify(broken.slice(0, 3))}`)
  }
}

/* --------------------------------- helpers -------------------------------- */

export function setting(key, fallback = null) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key)
  if (!row) return fallback
  try {
    return JSON.parse(row.value)
  } catch {
    return fallback
  }
}

export function setSetting(key, value, actorId = null) {
  db.prepare(`INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
    .run(key, JSON.stringify(value), now())
  if (actorId) recordAudit({
    actorId, actorName: 'settings', actorRole: 'SYSTEM', action: 'Setting updated',
    entityType: 'setting', entityId: key, summary: 'Configuration changed',
  })
}

export function nextCounter(name) {
  db.prepare('INSERT INTO counters (name, value) VALUES (?, 1) ON CONFLICT(name) DO UPDATE SET value = value + 1').run(name)
  return db.prepare('SELECT value FROM counters WHERE name = ?').get(name).value
}

export function transaction(fn) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

const chainHash = (previous, payload) => crypto.createHash('sha256').update(`${previous}|${payload}`).digest('hex')

export function recordAudit({
  actorId = null, actorName = 'system', actorRole = 'SYSTEM', agencyId = null,
  action, entityType, entityId = null, summary = '', reason = null, requestId = null,
}) {
  const at = now()
  const previous = db.prepare('SELECT hash FROM audit_log ORDER BY id DESC LIMIT 1').get()?.hash || 'genesis'
  const hash = chainHash(previous, `${at}|${actorId}|${actorName}|${actorRole}|${action}|${entityType}|${entityId}|${summary}`)
  db.prepare(`INSERT INTO audit_log
    (at, actor_id, actor_name, actor_role, agency_id, action, entity_type, entity_id, summary, reason, request_id, prev_hash, hash)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(at, actorId, actorName, actorRole, agencyId, action, entityType, entityId, summary, reason, requestId, previous, hash)
}

export function notify({ audience, type, title, body = '', entityType = null, entityId = null, agencyId = null, userId = null }) {
  db.prepare(`INSERT INTO notifications (user_id, agency_id, audience, type, title, body, entity_type, entity_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(userId, agencyId, audience, type, title, body, entityType, entityId, now())
}

export function queueEmail({ to, subject, body }) {
  db.prepare('INSERT INTO outbox (to_email, subject, body, created_at) VALUES (?, ?, ?, ?)')
    .run(to, subject, body, now())
}

/* ---------------------------------- seed ---------------------------------- */

function majorRows() {
  const schools = new Map(SCHOOLS.map((school) => [school.id, school]))
  return PROGRAMMES.map((programme) => {
    const school = schools.get(programme.schoolId)
    return {
      id: programme.id,
      code: programme.code,
      name_en: programme.name.en,
      name_zh: programme.name.zh,
      school_en: school?.name.en || 'SYCU',
      school_zh: school?.name.zh || '沈阳城市学院',
      degree: 'Bachelor',
      years: programme.years,
      tuition: programme.tuition,
      currency: 'CNY',
      language: programme.language === 'ZH' ? 'Chinese' : 'English',
    }
  })
}

function isoDay(offsetDays = 0) {
  return new Date(Date.now() + offsetDays * 86400000).toISOString().slice(0, 10)
}

const DEMO_PASSWORD = 'SycAgent!2026'

function seed() {
  const at = now()

  const settings = {
    institution: {
      nameEn: 'Shenyang City University',
      nameZh: '沈阳城市学院',
      addressEn: 'No. 2, Wenhua Road, Hunnan District, Shenyang, Liaoning, China',
      addressZh: '中国辽宁省沈阳市浑南区文化路2号',
      website: 'https://www.shenyangcu.edu.cn',
      admissionsEmail: 'international@sycu.edu.cn',
      admissionsPhone: '+86 24 8959 7666',
    },
    eligibility: ELIGIBILITY,
    countryPolicy: COUNTRY_POLICY,
    fees: FEES,
    paymentAccount: PAYMENT_ACCOUNT,
    workflow: WORKFLOW_RULES,
    documentRules: DOCUMENT_RULES,
    scholarship: { policy: '', deadline: '' },
    documents: { allowedMime: ['application/pdf', 'image/jpeg', 'image/png', 'video/mp4'], maxBytes: 16 * 1024 * 1024, requireScan: false },
    exportMapping: {
      version: 'SYCUMAIN-STUDENT-IMPORT-2026.1',
      columns: [
        { key: 'familyName', header: 'last_name' },
        { key: 'givenName', header: 'first_name' },
        { key: 'email', header: 'email' },
        { key: 'studentId', header: 'student_id' },
      ],
      note: 'Matches POST /api/v1/students/import: student_id, first_name, last_name, email. The importer does not accept passport fields.',
    },
    studentNumber: {
      enabled: true,
      pattern: 'SYCU-{year}-{seq:6}',
      scope: 'intake',
      note: 'Proposal: assign at export time, once per student, never reused. Confirm the format with the registrar before the first production import.',
    },
    notifications: { from: 'admissions@sycu.edu.cn', provider: 'outbox' },
  }
  for (const [key, value] of Object.entries(settings)) {
    /* A migration may have written a newer default already; keep that value. */
    db.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO NOTHING')
      .run(key, JSON.stringify(value), at)
  }

  const intakes = [
    { id: 'INT-2026-09', code: '2026-09', label_en: 'September 2026', label_zh: '2026年9月', opens_on: isoDay(-60), closes_on: isoDay(90), status: 'OPEN' },
    { id: 'INT-2027-03', code: '2027-03', label_en: 'March 2027', label_zh: '2027年3月', opens_on: isoDay(30), closes_on: isoDay(240), status: 'OPEN' },
    { id: 'INT-2027-09', code: '2027-09', label_en: 'September 2027', label_zh: '2027年9月', opens_on: isoDay(-10), closes_on: isoDay(300), status: 'OPEN' },
  ]
  for (const intake of intakes) {
    db.prepare(`INSERT INTO intakes (id, code, label_en, label_zh, opens_on, closes_on, status)
      VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(intake.id, intake.code, intake.label_en, intake.label_zh, intake.opens_on, intake.closes_on, intake.status)
  }

  for (const major of majorRows()) {
    db.prepare(`INSERT INTO majors (id, code, name_en, name_zh, school_en, school_zh, degree, years, tuition, currency, language, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`)
      .run(major.id, major.code, major.name_en, major.name_zh, major.school_en, major.school_zh, major.degree, major.years, major.tuition, major.currency, major.language, at, at)
  }

  const quotaPlan = [
    ['INT-2026-09', '*', 200],
    ['INT-2026-09', 'India', 40],
    ['INT-2026-09', 'Nigeria', 10],
    ['INT-2027-03', '*', 60],
    ['INT-2027-09', '*', 100],
  ]
  for (const [intakeId, country, capacity] of quotaPlan) {
    db.prepare(`INSERT INTO quotas (intake_id, country, capacity, updated_at) VALUES (?, ?, ?, ?)`)
      .run(intakeId, country, capacity, at)
  }

  const requirements = [
    ['passport', 'Passport bio page', '护照资料页', 'STAGE2', 1],
    ['photo', 'Passport-style photograph', '护照照片', 'STAGE2', 1],
    ['certificate', 'Highest education certificate', '最高学历证书', 'STAGE2', 1],
    ['transcript', 'Academic transcript', '成绩单', 'STAGE2', 1],
    ['medical', 'Medical examination record', '体检记录', 'STAGE2', 1],
    ['police', 'Police clearance certificate', '无犯罪记录证明', 'STAGE2', 0],
  ]
  for (const [code, labelEn, labelZh, stage, required] of requirements) {
    db.prepare(`INSERT INTO document_requirements (id, code, label_en, label_zh, stage, required, active)
      VALUES (?, ?, ?, ?, ?, ?, 1)`)
      .run(`REQ-${code.toUpperCase()}`, code, labelEn, labelZh, stage, required)
  }

  const password = hashPassword(DEMO_PASSWORD)
  const insertUser = (id, email, name, role, agencyId, mustChange = 0) => {
    db.prepare(`INSERT INTO users (id, email, name, role, agency_id, password_hash, must_change_password, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`)
      .run(id, email, name, role, agencyId, password, mustChange, at, at)
  }

  if (process.env.SYCU_DEMO === '0') {
    const email = (process.env.SYCU_ADMIN_EMAIL || '').trim().toLowerCase()
    const bootstrap = process.env.SYCU_ADMIN_PASSWORD || ''
    if (email && bootstrap) {
      db.prepare(`INSERT INTO users (id, email, name, role, agency_id, password_hash, must_change_password, status, created_at, updated_at)
        VALUES (?, ?, ?, 'ADMIN', NULL, ?, 1, 'ACTIVE', ?, ?)`)
        .run('USR-ADMIN', email, 'System Administrator', hashPassword(bootstrap), at, at)
    } else {
      console.warn('[seed] SYCU_DEMO=0 and no SYCU_ADMIN_EMAIL/SYCU_ADMIN_PASSWORD: no admin account was created')
    }
    recordAudit({
      actorId: 'SYSTEM', actorName: 'System', actorRole: 'ADMIN',
      action: 'System initialised', entityType: 'system', entityId: 'seed',
      summary: `Created institutional configuration, ${majorRows().length} majors and ${intakes.length} intakes`,
    })
    return
  }

  insertUser('USR-ADMIN', 'admin@sycu.edu.cn', 'Registrar Admin', 'ADMIN', null)
  insertUser('USR-MGMT', 'admissions@sycu.edu.cn', 'Dr. Elena Vasquez', 'MANAGEMENT', null)
  insertUser('USR-MGMT-2', 'officer@sycu.edu.cn', 'Chen Wei', 'MANAGEMENT', null)

  db.prepare(`INSERT INTO agencies (id, ref, name, legal_name, country, city, address, phone, website, licence, contact_name, contact_email, contact_phone, contract_start, contract_end, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`)
    .run('AGY-NORTHLINE', 'SYCU-AG-001', 'Northline Education Group', 'Northline Education Pvt Ltd', 'India', 'Bengaluru',
      '14 MG Road, Bengaluru 560001', '+91 80 4123 9000', 'https://northline.example.edu', 'ICEF 2291',
      'Priya Nair', 'priya@northline.edu', '+91 98450 11223', isoDay(-400), isoDay(330), at, at)

  db.prepare(`INSERT INTO agencies (id, ref, name, legal_name, country, city, address, phone, website, licence, contact_name, contact_email, contact_phone, contract_start, contract_end, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`)
    .run('AGY-CEDAR', 'SYCU-AG-002', 'Cedar & Co. Study Abroad', 'Cedar and Company JSC', 'Vietnam', 'Hanoi',
      '88 Tran Hung Dao, Hanoi', '+84 24 3942 1188', 'https://cedarco.example.vn', 'ICEAA 4417',
      'Linh Tran', 'linh@cedarco.edu.vn', '+84 90 412 7788', isoDay(-220), isoDay(20), at, at)

  insertUser('USR-NORTHLINE', 'priya@northline.edu', 'Priya Nair', 'AGENCY', 'AGY-NORTHLINE')
  insertUser('USR-NORTHLINE-2', 'arjun@northline.edu', 'Arjun Mehta', 'AGENCY', 'AGY-NORTHLINE')
  insertUser('USR-CEDAR', 'linh@cedarco.edu.vn', 'Linh Tran', 'AGENCY', 'AGY-CEDAR')

  const apps = [
    {
      ref: 'SYCU-A-2026-000101', agency: 'AGY-NORTHLINE', createdBy: 'USR-NORTHLINE', status: 'UNDER_REVIEW',
      major: 'cs', intake: 'INT-2026-09',
      student: {
        passport_no: 'P1234567', passport_country: 'India', full_name: 'Aarav Sharma', dob: '2004-03-14',
        nationality: 'India', gender: 'Male', email: 'aarav.sharma@example.com', phone: '+91 98765 43210',
        address: 'Sector 22, Chandigarh, India',
        academic: { school: 'DPS Chandigarh', graduationYear: '2025', gpa: '88%', englishTest: 'IELTS 6.5' },
      },
      submittedAt: isoDay(-6), note: 'Complete application submitted with academic records.',
    },
    {
      ref: 'SYCU-A-2026-000102', agency: 'AGY-NORTHLINE', createdBy: 'USR-NORTHLINE', status: 'PRE_ADMISSION_ISSUED',
      major: 'business-admin', intake: 'INT-2026-09',
      student: {
        passport_no: 'P7654321', passport_country: 'India', full_name: 'Isha Patel', dob: '2005-07-02',
        nationality: 'India', gender: 'Female', email: 'isha.patel@example.com', phone: '+91 99887 76655',
        address: 'Satellite, Ahmedabad, India',
        academic: { school: 'St. Xavier’s Ahmedabad', graduationYear: '2025', gpa: '91%', englishTest: 'IELTS 7.0' },
      },
      submittedAt: isoDay(-14), decidedAt: isoDay(-8),
      note: 'Pre-admission notice issued. Documents requested.',
    },
    {
      ref: 'SYCU-A-2026-000103', agency: 'AGY-CEDAR', createdBy: 'USR-CEDAR', status: 'DOCUMENTS_REQUIRED',
      major: 'international-trade', intake: 'INT-2026-09',
      student: {
        passport_no: 'C9988776', passport_country: 'Vietnam', full_name: 'Minh Anh Nguyen', dob: '2003-11-21',
        nationality: 'Vietnam', gender: 'Female', email: 'minhanh.nguyen@example.com', phone: '+84 91 234 5678',
        address: 'Hai Ba Trung, Hanoi, Vietnam',
        academic: { school: 'Hanoi Amsterdam High School', graduationYear: '2024', gpa: '8.9/10', englishTest: 'IELTS 6.5' },
      },
      submittedAt: isoDay(-20), decidedAt: isoDay(-12),
      note: 'Transcript rejected: scan is unreadable. Replacement requested.',
    },
    {
      ref: 'SYCU-A-2026-000104', agency: 'AGY-NORTHLINE', createdBy: 'USR-NORTHLINE-2', status: 'DRAFT',
      major: 'medical-lab', intake: 'INT-2027-03',
      student: {
        passport_no: 'P5566778', passport_country: 'India', full_name: 'Rohan Verma', dob: '2006-01-09',
        nationality: 'India', gender: 'Male', email: 'rohan.verma@example.com', phone: '+91 90000 12345',
        address: 'Jaipur, Rajasthan, India',
        academic: { school: 'Neerja Modi School', graduationYear: '2026', gpa: 'Pending', englishTest: 'Not taken' },
      },
      submittedAt: null,
      note: 'Draft - passport expiry date and transcript still needed.',
    },
    {
      ref: 'SYCU-A-2026-000105', agency: 'AGY-CEDAR', createdBy: 'USR-CEDAR', status: 'ADMISSION_NOTICE_ISSUED',
      major: 'accounting', intake: 'INT-2026-09',
      student: {
        passport_no: 'C1122334', passport_country: 'Vietnam', full_name: 'Thi Lan Pham', dob: '2004-09-30',
        nationality: 'Vietnam', gender: 'Female', email: 'thilan.pham@example.com', phone: '+84 93 876 5432',
        address: 'Da Nang, Vietnam',
        academic: { school: 'Da Nang Le Quy Don', graduationYear: '2024', gpa: '9.1/10', englishTest: 'IELTS 6.0' },
      },
      submittedAt: isoDay(-40), decidedAt: isoDay(-30),
      note: 'Admission notice issued. Visa support pending.',
    },
    {
      ref: 'SYCU-A-2026-000106', agency: 'AGY-NORTHLINE', createdBy: 'USR-NORTHLINE', status: 'COMPLETED',
      major: 'cs', intake: 'INT-2026-09',
      student: {
        passport_no: 'P3344556', passport_country: 'India', full_name: 'Kavya Reddy', dob: '2004-05-18',
        nationality: 'India', gender: 'Female', email: 'kavya.reddy@example.com', phone: '+91 91777 88899',
        address: 'Hyderabad, Telangana, India',
        academic: { school: 'Narayana Junior College', graduationYear: '2024', gpa: '95%', englishTest: 'IELTS 7.5' },
      },
      submittedAt: isoDay(-70), decidedAt: isoDay(-55),
      note: 'Visa support issued. Migration export ready.',
    },
  ]

  for (const app of apps) {
    const studentId = uuid()
    db.prepare(`INSERT INTO students (id, passport_no, passport_normalized, passport_country, full_name, dob, nationality, gender, email, phone, address, academic, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(studentId, app.student.passport_no, app.student.passport_no.toUpperCase().replace(/[^A-Z0-9]/g, ''),
        app.student.passport_country, app.student.full_name, app.student.dob, app.student.nationality,
        app.student.gender, app.student.email, app.student.phone, app.student.address,
        JSON.stringify(app.student.academic), at, at)

    const applicationId = uuid()
    db.prepare(`INSERT INTO applications (id, ref, agency_id, student_id, major_id, intake_id, status, created_by,
      submitted_at, decided_at, decision_reason, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(applicationId, app.ref, app.agency, studentId, app.major, app.intake, app.status, app.createdBy,
        app.submittedAt ?? null, app.decidedAt ?? null, app.decidedAt ? 'Approved after academic review.' : null, at, at)

    db.prepare(`INSERT INTO application_events (application_id, at, actor_id, actor_name, actor_role, action, from_status, to_status, note)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(applicationId, at, app.createdBy, 'Agency user', 'AGENCY', 'Application created', null, 'DRAFT', app.note)

    if (app.submittedAt) {
      db.prepare(`INSERT INTO application_events (application_id, at, actor_id, actor_name, actor_role, action, from_status, to_status, note)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(applicationId, app.submittedAt, app.createdBy, 'Agency user', 'AGENCY', 'Application submitted', 'DRAFT', 'SUBMITTED', 'Submitted for institutional review.')
    }

    if (app.status !== 'DRAFT') {
      const reserved = ['PRE_ADMISSION_ISSUED', 'DOCUMENTS_REQUIRED', 'DOCUMENTS_PENDING', 'DOCUMENTS_UNDER_REVIEW',
        'DOCUMENTS_ACCEPTED', 'ADMISSION_APPROVED', 'ADMISSION_NOTICE_ISSUED', 'VISA_DOCUMENT_PENDING',
        'VISA_DOCUMENT_READY', 'COMPLETED'].includes(app.status)
      if (reserved) {
        const quota = db.prepare("SELECT id FROM quotas WHERE intake_id = ? AND country = '*'").get(app.intake)
        if (quota) db.prepare('UPDATE quotas SET reserved = reserved + 1 WHERE id = ?').run(quota.id)
      }
      recordAudit({
        actorId: 'USR-MGMT', actorName: 'Dr. Elena Vasquez', actorRole: 'MANAGEMENT',
        agencyId: app.agency, action: 'Application decision recorded', entityType: 'application',
        entityId: applicationId, summary: `Seeded status ${app.status}`,
      })
    }
  }

  recordAudit({
    actorId: 'USR-ADMIN', actorName: 'Registrar Admin', actorRole: 'ADMIN',
    action: 'System initialised', entityType: 'system', entityId: 'seed',
    summary: `Seeded ${apps.length} applications, ${majorRows().length} majors, ${intakes.length} intakes`,
  })
}

migrate()

const seeded = db.prepare('SELECT COUNT(*) AS count FROM users').get().count
if (seeded === 0) {
  db.exec('BEGIN IMMEDIATE')
  try {
    seed()
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export { DEMO_ACCOUNTS } from './demo.js'

export { DB_FILE }
