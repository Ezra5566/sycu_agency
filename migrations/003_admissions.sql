-- SYCU Agency Admissions System — PostgreSQL schema, version 3
-- Admissions workflow: applicant details, document rules, payments, templates,
-- notice stages and arrival / registration. Applied by `node scripts/migrate.js`.

ALTER TABLE students ADD COLUMN IF NOT EXISTS passport_expiry text;
ALTER TABLE students ADD COLUMN IF NOT EXISTS residence_country text;
ALTER TABLE students ADD COLUMN IF NOT EXISTS residence_since text;
ALTER TABLE students ADD COLUMN IF NOT EXISTS family jsonb;
ALTER TABLE students ADD COLUMN IF NOT EXISTS education jsonb;
ALTER TABLE students ADD COLUMN IF NOT EXISTS declarations jsonb;

ALTER TABLE applications ADD COLUMN IF NOT EXISTS eligibility_override jsonb;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS provincial_status text;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS provincial_at timestamptz;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS jw202_stage1_issued_at timestamptz;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS jw202_stage2_issued_at timestamptz;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS arrival_expected_on date;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS arrived_at timestamptz;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS arrival_confirmed_by text;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS arrival_note text;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS registered_at timestamptz;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS registration_completed_by text;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS registration_note text;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS registration_checklist jsonb;

ALTER TABLE notices ADD COLUMN IF NOT EXISTS stage text;
ALTER TABLE notices ADD COLUMN IF NOT EXISTS issue_date date;
ALTER TABLE notices ADD COLUMN IF NOT EXISTS expires_on date;
ALTER TABLE notices ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'ISSUED';

ALTER TABLE documents ADD COLUMN IF NOT EXISTS replacement_requested smallint NOT NULL DEFAULT 0;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS comment_agency text;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS comment_internal text;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS issued_on date;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS validation jsonb;

ALTER TABLE document_requirements ADD COLUMN IF NOT EXISTS sequence integer NOT NULL DEFAULT 0;
ALTER TABLE document_requirements ADD COLUMN IF NOT EXISTS validity_months integer;
ALTER TABLE document_requirements ADD COLUMN IF NOT EXISTS min_width integer;
ALTER TABLE document_requirements ADD COLUMN IF NOT EXISTS min_height integer;
ALTER TABLE document_requirements ADD COLUMN IF NOT EXISTS max_kb integer;
ALTER TABLE document_requirements ADD COLUMN IF NOT EXISTS condition text NOT NULL DEFAULT 'ALWAYS';
ALTER TABLE document_requirements ADD COLUMN IF NOT EXISTS instructions text;
ALTER TABLE document_requirements ADD COLUMN IF NOT EXISTS allowed_mimes text;

CREATE TABLE IF NOT EXISTS payment_requests (
  id                    text PRIMARY KEY,
  application_id        text NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  kind                  text NOT NULL,
  stage                 text,
  amount                integer NOT NULL CHECK (amount >= 0),
  currency              text NOT NULL DEFAULT 'CNY',
  purpose               text NOT NULL,
  due_on                date,
  fee_snapshot          jsonb,
  instructions_snapshot jsonb,
  status                text NOT NULL DEFAULT 'REQUESTED' CHECK (status IN ('REQUESTED','PROOF_SUBMITTED','CONFIRMED','REJECTED','CANCELLED')),
  reference             text,
  requested_by          text,
  requested_at          timestamptz NOT NULL,
  updated_at            timestamptz NOT NULL,
  confirmed_by          text,
  confirmed_at          timestamptz,
  reject_reason         text
);
CREATE INDEX IF NOT EXISTS payment_requests_application ON payment_requests(application_id, kind);

CREATE TABLE IF NOT EXISTS payment_submissions (
  id                 text PRIMARY KEY,
  payment_request_id text NOT NULL REFERENCES payment_requests(id) ON DELETE CASCADE,
  application_id     text NOT NULL,
  filename           text NOT NULL,
  mime               text NOT NULL,
  size               integer NOT NULL,
  sha256             text NOT NULL,
  storage_key        text NOT NULL,
  reference          text,
  paid_on            date,
  amount             integer,
  note               text,
  submitted_by       text,
  submitted_at       timestamptz NOT NULL,
  status             text NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('SUBMITTED','CONFIRMED','REJECTED')),
  reviewed_by        text,
  reviewed_at        timestamptz,
  review_reason      text
);
CREATE INDEX IF NOT EXISTS payment_submissions_request ON payment_submissions(payment_request_id);

CREATE TABLE IF NOT EXISTS templates (
  id          text PRIMARY KEY,
  title_en    text NOT NULL,
  title_zh    text,
  category    text,
  filename    text NOT NULL,
  mime        text NOT NULL,
  size        integer NOT NULL,
  sha256      text NOT NULL,
  storage_key text NOT NULL,
  version     integer NOT NULL DEFAULT 1,
  published   smallint NOT NULL DEFAULT 1,
  uploaded_by text,
  uploaded_at timestamptz NOT NULL,
  notes       text
);

UPDATE applications SET status = CASE status
  WHEN 'PRE_ADMISSION_APPROVED' THEN 'INITIAL_ACCEPTED'
  WHEN 'DOCUMENTS_PENDING' THEN 'DOCUMENTS_REQUIRED'
  WHEN 'VISA_DOCUMENT_PENDING' THEN 'JW202_PROCESSING'
  WHEN 'VISA_DOCUMENT_READY' THEN 'JW202_ISSUED'
  WHEN 'COMPLETED' THEN 'REGISTERED'
  ELSE status END
WHERE status IN ('PRE_ADMISSION_APPROVED','DOCUMENTS_PENDING','VISA_DOCUMENT_PENDING','VISA_DOCUMENT_READY','COMPLETED');
