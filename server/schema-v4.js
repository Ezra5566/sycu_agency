/* SQLite schema version 4: admissions workflow (documents, payments, notices,
   arrival and registration, templates). The same shape exists in PostgreSQL
   migration 003_admissions.sql. New columns use TEXT/INTEGER in both drivers. */

export const SQLITE_V4 = `
ALTER TABLE students ADD COLUMN passport_expiry TEXT;
ALTER TABLE students ADD COLUMN residence_country TEXT;
ALTER TABLE students ADD COLUMN residence_since TEXT;
ALTER TABLE students ADD COLUMN family TEXT;
ALTER TABLE students ADD COLUMN education TEXT;
ALTER TABLE students ADD COLUMN declarations TEXT;

ALTER TABLE applications ADD COLUMN eligibility_override TEXT;
ALTER TABLE applications ADD COLUMN provincial_status TEXT;
ALTER TABLE applications ADD COLUMN provincial_at TEXT;
ALTER TABLE applications ADD COLUMN jw202_stage1_issued_at TEXT;
ALTER TABLE applications ADD COLUMN jw202_stage2_issued_at TEXT;
ALTER TABLE applications ADD COLUMN arrival_expected_on TEXT;
ALTER TABLE applications ADD COLUMN arrived_at TEXT;
ALTER TABLE applications ADD COLUMN arrival_confirmed_by TEXT;
ALTER TABLE applications ADD COLUMN arrival_note TEXT;
ALTER TABLE applications ADD COLUMN registered_at TEXT;
ALTER TABLE applications ADD COLUMN registration_completed_by TEXT;
ALTER TABLE applications ADD COLUMN registration_note TEXT;
ALTER TABLE applications ADD COLUMN registration_checklist TEXT;

ALTER TABLE notices ADD COLUMN stage TEXT;
ALTER TABLE notices ADD COLUMN issue_date TEXT;
ALTER TABLE notices ADD COLUMN expires_on TEXT;
ALTER TABLE notices ADD COLUMN status TEXT DEFAULT 'ISSUED';

ALTER TABLE documents ADD COLUMN replacement_requested INTEGER DEFAULT 0;
ALTER TABLE documents ADD COLUMN comment_agency TEXT;
ALTER TABLE documents ADD COLUMN comment_internal TEXT;
ALTER TABLE documents ADD COLUMN issued_on TEXT;
ALTER TABLE documents ADD COLUMN validation TEXT;

ALTER TABLE document_requirements ADD COLUMN sequence INTEGER DEFAULT 0;
ALTER TABLE document_requirements ADD COLUMN validity_months INTEGER;
ALTER TABLE document_requirements ADD COLUMN min_width INTEGER;
ALTER TABLE document_requirements ADD COLUMN min_height INTEGER;
ALTER TABLE document_requirements ADD COLUMN max_kb INTEGER;
ALTER TABLE document_requirements ADD COLUMN condition TEXT DEFAULT 'ALWAYS';
ALTER TABLE document_requirements ADD COLUMN instructions TEXT;
ALTER TABLE document_requirements ADD COLUMN allowed_mimes TEXT;

CREATE TABLE IF NOT EXISTS payment_requests (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  stage TEXT,
  amount INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'CNY',
  purpose TEXT NOT NULL,
  due_on TEXT,
  fee_snapshot TEXT,
  instructions_snapshot TEXT,
  status TEXT NOT NULL DEFAULT 'REQUESTED' CHECK (status IN ('REQUESTED','PROOF_SUBMITTED','CONFIRMED','REJECTED','CANCELLED')),
  reference TEXT,
  requested_by TEXT,
  requested_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  confirmed_by TEXT,
  confirmed_at TEXT,
  reject_reason TEXT
);
CREATE INDEX IF NOT EXISTS payment_requests_application ON payment_requests(application_id, kind);

CREATE TABLE IF NOT EXISTS payment_submissions (
  id TEXT PRIMARY KEY,
  payment_request_id TEXT NOT NULL REFERENCES payment_requests(id) ON DELETE CASCADE,
  application_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  reference TEXT,
  paid_on TEXT,
  amount INTEGER,
  note TEXT,
  submitted_by TEXT,
  submitted_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('SUBMITTED','CONFIRMED','REJECTED')),
  reviewed_by TEXT,
  reviewed_at TEXT,
  review_reason TEXT
);
CREATE INDEX IF NOT EXISTS payment_submissions_request ON payment_submissions(payment_request_id);

CREATE TABLE IF NOT EXISTS templates (
  id TEXT PRIMARY KEY,
  title_en TEXT NOT NULL,
  title_zh TEXT,
  category TEXT,
  filename TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  published INTEGER NOT NULL DEFAULT 1,
  uploaded_by TEXT,
  uploaded_at TEXT NOT NULL,
  notes TEXT
);

UPDATE applications SET status = CASE status
  WHEN 'PRE_ADMISSION_APPROVED' THEN 'INITIAL_ACCEPTED'
  WHEN 'DOCUMENTS_PENDING' THEN 'DOCUMENTS_REQUIRED'
  WHEN 'VISA_DOCUMENT_PENDING' THEN 'JW202_PROCESSING'
  WHEN 'VISA_DOCUMENT_READY' THEN 'JW202_ISSUED'
  WHEN 'COMPLETED' THEN 'REGISTERED'
  ELSE status END;
`
