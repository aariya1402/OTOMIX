-- P12-T01-S03-M01: persist explicit analysis failures without fake features.
-- Up
ALTER TABLE features
  ADD COLUMN error_code text;

ALTER TABLE features
  DROP CONSTRAINT features_analysis_status_check,
  ADD CONSTRAINT features_analysis_status_check
    CHECK (
      analysis_status IN ('placeholder', 'pending', 'complete', 'error')
      AND (
        (analysis_status = 'error' AND error_code IS NOT NULL)
        OR (analysis_status <> 'error' AND error_code IS NULL)
      )
    );

-- Down
DO $migration$
BEGIN
  IF EXISTS (SELECT 1 FROM features WHERE analysis_status = 'error') THEN
    RAISE EXCEPTION 'Cannot remove analysis error state while error rows exist';
  END IF;
END
$migration$;

ALTER TABLE features
  DROP CONSTRAINT features_analysis_status_check,
  ADD CONSTRAINT features_analysis_status_check
    CHECK (analysis_status IN ('placeholder', 'pending', 'complete'));

ALTER TABLE features
  DROP COLUMN error_code;
