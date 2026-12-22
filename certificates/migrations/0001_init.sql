-- Results from before the log uploader moved here, imported from the Archive
-- tab of the "TSPOTA Log Submissions" spreadsheet. Newer years come from the
-- uploader's own `submissions` table.
CREATE TABLE past_results (
  id INTEGER PRIMARY KEY,
  contest_year INTEGER NOT NULL,
  callsign TEXT NOT NULL,
  club_callsign TEXT NOT NULL,
  operator_class TEXT NOT NULL,
  total_score INTEGER NOT NULL,
  parks_activated INTEGER NOT NULL,
  parks_worked INTEGER NOT NULL,
  k5lrk_bonus INTEGER NOT NULL,
  multi_park_bonus INTEGER NOT NULL
);
CREATE INDEX past_results_year ON past_results (contest_year);

-- The years whose certificates can be downloaded.
CREATE TABLE certificate_years (
  contest_year INTEGER PRIMARY KEY
);
