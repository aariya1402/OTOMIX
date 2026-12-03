-- Up
ALTER TABLE tracks
  DROP CONSTRAINT IF EXISTS tracks_tenant_id_check;
ALTER TABLE tracks
  ADD CONSTRAINT tracks_tenant_id_check CHECK (tenant_id IN ('otomix', 'otodj'));

ALTER TABLE source_declarations
  DROP CONSTRAINT IF EXISTS source_declarations_tenant_id_check;
ALTER TABLE source_declarations
  ADD CONSTRAINT source_declarations_tenant_id_check CHECK (tenant_id IN ('otomix', 'otodj'));

-- Down
ALTER TABLE source_declarations
  DROP CONSTRAINT IF EXISTS source_declarations_tenant_id_check;
ALTER TABLE source_declarations
  ADD CONSTRAINT source_declarations_tenant_id_check CHECK (tenant_id = 'otomix');

ALTER TABLE tracks
  DROP CONSTRAINT IF EXISTS tracks_tenant_id_check;
ALTER TABLE tracks
  ADD CONSTRAINT tracks_tenant_id_check CHECK (tenant_id = 'otomix');
