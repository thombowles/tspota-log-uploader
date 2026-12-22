-- One row per submission. A station that submits again gets a new row; the
-- newest row for a callsign is the one that counts.
CREATE TABLE submissions (
  id TEXT PRIMARY KEY,
  submitted_at TEXT NOT NULL,
  callsign TEXT NOT NULL,
  email TEXT NOT NULL,
  club_callsign TEXT NOT NULL DEFAULT '',
  operator_class TEXT NOT NULL,
  power_class TEXT NOT NULL,
  total_score INTEGER NOT NULL,
  cw_qsos INTEGER NOT NULL,
  phone_qsos INTEGER NOT NULL,
  digital_qsos INTEGER NOT NULL,
  total_valid_qsos INTEGER NOT NULL,
  qso_points INTEGER NOT NULL,
  parks_activated TEXT NOT NULL DEFAULT '',
  parks_worked TEXT NOT NULL DEFAULT '',
  power_multiplier INTEGER NOT NULL,
  parks_worked_multiplier INTEGER NOT NULL,
  parks_activated_multiplier INTEGER NOT NULL,
  k5lrk_bonus INTEGER NOT NULL,
  multi_park_bonus INTEGER NOT NULL,
  photo_report_bonus INTEGER NOT NULL,
  total_bonus_points INTEGER NOT NULL,
  invalid_qso_count INTEGER NOT NULL,
  invalid_qsos TEXT NOT NULL DEFAULT '',
  file_errors TEXT NOT NULL DEFAULT '',
  activation_report TEXT NOT NULL DEFAULT ''
);
CREATE INDEX submissions_callsign ON submissions (callsign, submitted_at);

-- Uploaded logs and photos. A file is uploaded first and has no submission
-- until the form is submitted; files never claimed are deleted after a day.
CREATE TABLE files (
  id TEXT PRIMARY KEY,
  submission_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('log', 'photo')),
  name TEXT NOT NULL,
  size INTEGER NOT NULL,
  uploaded_at TEXT NOT NULL,
  -- Logs only: JSON arrays, as returned by readLog in src/scoring.js.
  errors TEXT,
  qsos TEXT
);
CREATE INDEX files_submission ON files (submission_id);

-- File contents, kept apart from `files` so each row stays under D1's 2 MB
-- row limit. A log is stored as its text, a photo as base64.
CREATE TABLE file_data (
  file_id TEXT PRIMARY KEY,
  data TEXT NOT NULL
);

CREATE TABLE parks (
  reference TEXT PRIMARY KEY
);

-- contest_start and contest_end (UTC, ISO 8601), set on the admin page.
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
