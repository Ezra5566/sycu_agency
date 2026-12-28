-- Date of birth on student self-application requests.
-- Used to show the applicant's age to the admissions office and to prefill the
-- student profile after the request is accepted.

ALTER TABLE student_requests ADD COLUMN IF NOT EXISTS dob text;
