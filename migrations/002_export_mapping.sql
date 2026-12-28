-- The previous export mapping was a guess. It did not contain student_id, which
-- POST /api/v1/students/import requires, so the file could never be imported.
-- This mapping matches the real template.

UPDATE settings
SET value = jsonb_build_object(
      'version', 'SYCUMAIN-STUDENT-IMPORT-2026.1',
      'columns', jsonb_build_array(
        jsonb_build_object('key', 'familyName', 'header', 'last_name'),
        jsonb_build_object('key', 'givenName', 'header', 'first_name'),
        jsonb_build_object('key', 'email', 'header', 'email'),
        jsonb_build_object('key', 'studentId', 'header', 'student_id')
      ),
      'note', 'Matches POST /api/v1/students/import: student_id, first_name, last_name, email. The importer does not accept passport fields.'
    ),
    updated_at = now()
WHERE key = 'exportMapping';
