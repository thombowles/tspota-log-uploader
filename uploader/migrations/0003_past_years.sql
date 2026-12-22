-- Entries from the spreadsheet the Apps Script version filled in, loaded with
-- tools/sheet-to-sql.py. A year with any of these is archived: they are its
-- results, and anything uploaded for that year afterwards does not count.
ALTER TABLE submissions ADD COLUMN imported INTEGER NOT NULL DEFAULT 0;
-- Their log and photo files stayed in Google Drive; this is the sheet's list.
ALTER TABLE submissions ADD COLUMN drive_files TEXT NOT NULL DEFAULT '';
CREATE INDEX submissions_imported ON submissions (contest_year) WHERE imported = 1;

-- Who uploaded a file, as typed on the form, to help someone who uploaded a
-- log but never got as far as submitting it.
ALTER TABLE files ADD COLUMN callsign TEXT NOT NULL DEFAULT '';
