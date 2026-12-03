-- Up
CREATE TABLE sets (
  set_id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      text NOT NULL CHECK (tenant_id IN ('otomix','otodj')),
  name           text NOT NULL,
  track_ids      uuid[] NOT NULL,
  schema_version text NOT NULL,
  target         text NOT NULL CHECK (target IN ('rekordbox','traktor','virtualdj','serato')),
  status         text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','exporting','completed','failed')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, set_id, target, schema_version)
);

CREATE INDEX sets_tenant_idx ON sets (tenant_id);
CREATE INDEX sets_status_idx ON sets (tenant_id, status);

ALTER TABLE sets ENABLE ROW LEVEL SECURITY;

CREATE POLICY sets_tenant_isolation ON sets
  USING (tenant_id = current_setting('app.current_tenant', true))
  WITH CHECK (tenant_id = current_setting('app.current_tenant', true));

CREATE TABLE export_jobs (
  job_id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      text NOT NULL CHECK (tenant_id IN ('otomix','otodj')),
  set_id         uuid NOT NULL REFERENCES sets(set_id) ON DELETE CASCADE,
  target         text NOT NULL CHECK (target IN ('rekordbox','traktor','virtualdj','serato')),
  schema_version text NOT NULL,
  status         text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','running','completed','failed')),
  result_xml     text,
  error_message  text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  completed_at   timestamptz,
  UNIQUE (tenant_id, set_id, target, schema_version)
);

CREATE INDEX export_jobs_tenant_idx ON export_jobs (tenant_id);
CREATE INDEX export_jobs_status_idx ON export_jobs (tenant_id, status);
CREATE INDEX export_jobs_set_idx ON export_jobs (set_id);

ALTER TABLE export_jobs ENABLE ROW LEVEL SECURITY;

CREATE POLICY export_jobs_tenant_isolation ON export_jobs
  USING (tenant_id = current_setting('app.current_tenant', true))
  WITH CHECK (tenant_id = current_setting('app.current_tenant', true));

-- Down
DROP POLICY IF EXISTS export_jobs_tenant_isolation ON export_jobs;
DROP TABLE IF EXISTS export_jobs;
DROP POLICY IF EXISTS sets_tenant_isolation ON sets;
DROP TABLE IF EXISTS sets;