-- One row per registration. A station that registers again gets a new row; the
-- newest row for a callsign and year is the one shown.
CREATE TABLE registrations (
  id TEXT PRIMARY KEY,
  contest_year INTEGER NOT NULL,
  registered_at TEXT NOT NULL,
  callsign TEXT NOT NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  operating_class TEXT NOT NULL,
  power_class TEXT NOT NULL,
  modes TEXT NOT NULL,
  -- "US-3051 (Ray Roberts Lake State Park); US-3000 (...)"
  friday TEXT NOT NULL DEFAULT '',
  saturday TEXT NOT NULL DEFAULT '',
  sunday TEXT NOT NULL DEFAULT '',
  comments TEXT NOT NULL DEFAULT ''
);
CREATE INDEX registrations_entry ON registrations (contest_year, callsign, registered_at);

-- The Texas state parks known to POTA, as of the last weekly update.
CREATE TABLE park_details (
  reference TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  latitude REAL,
  longitude REAL
);

-- What each weekly update did. kind: updated | unchanged | failed
CREATE TABLE park_updates (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  kind TEXT NOT NULL,
  message TEXT NOT NULL
);
