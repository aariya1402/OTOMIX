-- P12-T01-S02-M01: represent unanalysed features without fabricated values.
-- Up
ALTER TABLE features
  ALTER COLUMN bpm DROP NOT NULL,
  ALTER COLUMN camelot_key DROP NOT NULL,
  ALTER COLUMN energy_scalar DROP NOT NULL,
  ALTER COLUMN energy_stars DROP NOT NULL,
  ALTER COLUMN mixability DROP NOT NULL,
  ALTER COLUMN groove_mode DROP NOT NULL;

ALTER TABLE outbox
  ADD COLUMN delivered_at timestamptz,
  ADD COLUMN delivery_status text;

-- Down
DO $migration$
BEGIN
  IF EXISTS (
    SELECT 1 FROM features
    WHERE bpm IS NULL
       OR camelot_key IS NULL
       OR energy_scalar IS NULL
       OR energy_stars IS NULL
       OR mixability IS NULL
       OR groove_mode IS NULL
  ) THEN
    RAISE EXCEPTION 'Cannot restore NOT NULL feature columns while incomplete feature rows exist';
  END IF;
  IF EXISTS (SELECT 1 FROM outbox WHERE delivered_at IS NOT NULL OR delivery_status IS NOT NULL) THEN
    RAISE EXCEPTION 'Cannot remove outbox delivery state while it is in use';
  END IF;
END
$migration$;

ALTER TABLE features
  ALTER COLUMN bpm SET NOT NULL,
  ALTER COLUMN camelot_key SET NOT NULL,
  ALTER COLUMN energy_scalar SET NOT NULL,
  ALTER COLUMN energy_stars SET NOT NULL,
  ALTER COLUMN mixability SET NOT NULL,
  ALTER COLUMN groove_mode SET NOT NULL;

ALTER TABLE outbox
  DROP COLUMN delivery_status,
  DROP COLUMN delivered_at;
