-- Student self-application and student portal.
-- Students apply from the public page, staff accept or decline the request,
-- and an accepted student gets a STUDENT account linked to one application.

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
  CHECK (role IN ('ADMIN','MANAGEMENT','AGENCY','STUDENT'));

-- A student application can be created without an agency.
ALTER TABLE applications ALTER COLUMN agency_id DROP NOT NULL;

ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_audience_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_audience_check
  CHECK (audience IN ('STAFF','AGENCY','STUDENT'));
CREATE INDEX IF NOT EXISTS notifications_user ON notifications(user_id, read);

CREATE TABLE IF NOT EXISTS student_requests (
  id                text PRIMARY KEY,
  ref               text NOT NULL UNIQUE,
  full_name         text NOT NULL,
  email             text NOT NULL,
  phone             text,
  nationality       text,
  major_id          text,
  intake_id         text,
  highest_education text,
  graduation_year   text,
  grade             text,
  english_level     text,
  motivation        text NOT NULL,
  status            text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ACCEPTED','DECLINED')),
  decision_note     text,
  reviewed_by       text,
  reviewed_at       timestamptz,
  user_id           text,
  application_id    text,
  created_at        timestamptz NOT NULL,
  updated_at        timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS student_requests_email ON student_requests(lower(email));
CREATE INDEX IF NOT EXISTS student_requests_status ON student_requests(status, created_at);
CREATE INDEX IF NOT EXISTS student_requests_user ON student_requests(user_id);
