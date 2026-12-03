-- Up
ALTER TABLE features
  ADD COLUMN IF NOT EXISTS url text;

-- Down
ALTER TABLE features
  DROP COLUMN IF EXISTS url;
