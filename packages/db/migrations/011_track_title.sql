-- Up
ALTER TABLE tracks
  ADD COLUMN IF NOT EXISTS title text NOT NULL DEFAULT '';

-- Down
ALTER TABLE tracks
  DROP COLUMN title;
