-- The entry an admin chose for a station that sent several. Without one, the
-- newest counts.
ALTER TABLE submissions ADD COLUMN picked INTEGER NOT NULL DEFAULT 0;

-- What the website shows for a year, copied from `submissions` when an admin
-- publishes it, so later uploads and score changes stay private until then.
CREATE TABLE published_years (
  contest_year INTEGER PRIMARY KEY,
  published_at TEXT NOT NULL,
  published_by TEXT NOT NULL
);
CREATE TABLE published_results (
  id INTEGER PRIMARY KEY,
  contest_year INTEGER NOT NULL,
  callsign TEXT NOT NULL,
  club_callsign TEXT NOT NULL,
  operator_class TEXT NOT NULL,
  power_class TEXT NOT NULL,
  total_score INTEGER NOT NULL,
  parks_activated TEXT NOT NULL,
  parks_worked TEXT NOT NULL,
  k5lrk_bonus INTEGER NOT NULL,
  multi_park_bonus INTEGER NOT NULL
);
CREATE UNIQUE INDEX published_results_station ON published_results (contest_year, callsign);
