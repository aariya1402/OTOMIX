-- 008_features_has_kick.sql
-- OTOMIX §9.11 - Add has_kick column to features table
-- This column stores whether a track has a detected kick drum

-- Up
ALTER TABLE features ADD COLUMN has_kick BOOLEAN NULL;

-- Down
ALTER TABLE features DROP COLUMN IF EXISTS has_kick;