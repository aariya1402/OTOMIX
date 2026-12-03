-- Up
CREATE TABLE purchases (
  purchase_id       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         text NOT NULL CHECK (tenant_id IN ('otomix','otodj')),
  provider_event_id text NOT NULL,
  provider          text NOT NULL,
  user_id           uuid NOT NULL,
  amount_cents      integer NOT NULL CHECK (amount_cents > 0),
  currency          text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  format            text NOT NULL CHECK (format IN ('mp3','wav','flac')),
  status            text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','completed','failed','refunded')),
  created_at        timestamptz NOT NULL DEFAULT now(),
  completed_at      timestamptz,
  UNIQUE (tenant_id, provider_event_id)
);

CREATE INDEX purchases_tenant_idx ON purchases (tenant_id);
CREATE INDEX purchases_user_idx ON purchases (tenant_id, user_id);
CREATE INDEX purchases_status_idx ON purchases (tenant_id, status);

ALTER TABLE purchases ENABLE ROW LEVEL SECURITY;

CREATE POLICY purchases_tenant_isolation ON purchases
  USING (tenant_id = current_setting('app.current_tenant', true))
  WITH CHECK (tenant_id = current_setting('app.current_tenant', true));

CREATE TABLE entitlements (
  entitlement_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      text NOT NULL CHECK (tenant_id IN ('otomix','otodj')),
  purchase_id    uuid NOT NULL REFERENCES purchases(purchase_id) ON DELETE CASCADE,
  user_id        uuid NOT NULL,
  set_id         uuid NOT NULL,
  format         text NOT NULL CHECK (format IN ('mp3','wav','flac')),
  bundle_id      uuid NOT NULL,
  granted_at     timestamptz NOT NULL DEFAULT now(),
  revoked_at     timestamptz
);

CREATE INDEX entitlements_tenant_idx ON entitlements (tenant_id);
CREATE INDEX entitlements_user_idx ON entitlements (tenant_id, user_id);
CREATE INDEX entitlements_purchase_idx ON entitlements (purchase_id);
CREATE INDEX entitlements_set_idx ON entitlements (set_id);

ALTER TABLE entitlements ENABLE ROW LEVEL SECURITY;

CREATE POLICY entitlements_tenant_isolation ON entitlements
  USING (tenant_id = current_setting('app.current_tenant', true))
  WITH CHECK (tenant_id = current_setting('app.current_tenant', true));

-- Down
DROP POLICY IF EXISTS entitlements_tenant_isolation ON entitlements;
DROP TABLE IF EXISTS entitlements;
DROP POLICY IF EXISTS purchases_tenant_isolation ON purchases;
DROP TABLE IF EXISTS purchases;