-- The contest an entry belongs to. Standings are per year, so a station that
-- enters again next year does not replace this year's entry.
ALTER TABLE submissions ADD COLUMN contest_year INTEGER NOT NULL DEFAULT 0;
UPDATE submissions SET contest_year = CAST(substr(submitted_at, 1, 4) AS INTEGER);
DROP INDEX submissions_callsign;
CREATE INDEX submissions_entry ON submissions (contest_year, callsign, submitted_at);

-- "Can we use your photos to help promote TSPOTA?" 1 = yes, 0 = no,
-- NULL = not asked, because the entry has no photos.
ALTER TABLE submissions ADD COLUMN photo_consent INTEGER;

-- Photos only. NULL = waiting for review.
ALTER TABLE files ADD COLUMN photo_status TEXT CHECK (photo_status IN ('published', 'skipped'));
ALTER TABLE files ADD COLUMN caption TEXT NOT NULL DEFAULT '';
ALTER TABLE files ADD COLUMN published_at TEXT;
CREATE INDEX files_published ON files (published_at) WHERE photo_status = 'published';

-- What happened on the site, for answering "my log would not upload".
CREATE TABLE events (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  kind TEXT NOT NULL,
  callsign TEXT NOT NULL DEFAULT '',
  file_name TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL
);
CREATE INDEX events_at ON events (at);
CREATE INDEX events_callsign ON events (callsign, at);
