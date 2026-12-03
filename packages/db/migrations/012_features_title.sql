-- Up
ALTER TABLE features
  ADD COLUMN IF NOT EXISTS title text;

-- Down
-- Keep this column to preserve title data that may predate the migration.
