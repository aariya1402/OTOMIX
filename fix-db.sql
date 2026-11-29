-- ایجاد اکستنشن ها
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ساخت جدول users
CREATE TABLE IF NOT EXISTS users (
    user_id uuid PRIMARY KEY,
    tenant_id text NOT NULL,
    role text NOT NULL
);

-- ساخت جدول tracks
CREATE TABLE IF NOT EXISTS tracks (
    track_id uuid PRIMARY KEY,
    tenant_id text NOT NULL,
    owner_id uuid NOT NULL REFERENCES users(user_id),
    content_sha256 text NOT NULL,
    format text NOT NULL,
    duration_ms bigint NOT NULL
);

-- ساخت جدول features
CREATE TABLE IF NOT EXISTS features (
    feature_id uuid PRIMARY KEY,
    tenant_id text NOT NULL,
    track_id uuid NOT NULL REFERENCES tracks(track_id),
    schema_version text NOT NULL,
    bpm numeric(6,3) NOT NULL,
    camelot_key text NOT NULL,
    energy_scalar numeric(5,4) NOT NULL,
    energy_stars smallint NOT NULL,
    mixability numeric(5,4) NOT NULL,
    groove_mode text NOT NULL,
    registry_json jsonb NOT NULL,
    analyzed_at timestamptz NOT NULL DEFAULT now(),
    has_kick boolean NULL
);

-- دادن دسترسی به app_user
CREATE ROLE app_user LOGIN PASSWORD 'app_user_password';
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO app_user;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO app_user;

-- تزریق دیتای تستی
INSERT INTO users (user_id, tenant_id, role) VALUES ('00000000-0000-0000-0000-000000000001', 'otomix', 'end_user');

INSERT INTO tracks (track_id, tenant_id, owner_id, content_sha256, format, duration_ms) VALUES 
('11111111-1111-1111-1111-111111111111', 'otomix', '00000000-0000-0000-0000-000000000001', 'hash1', 'mp3', 300000),
('22222222-2222-2222-2222-222222222222', 'otomix', '00000000-0000-0000-0000-000000000001', 'hash2', 'mp3', 240000);

INSERT INTO features (feature_id, tenant_id, track_id, schema_version, bpm, camelot_key, energy_scalar, energy_stars, mixability, groove_mode, registry_json, has_kick) VALUES 
('33333333-3333-3333-3333-333333333333', 'otomix', '11111111-1111-1111-1111-111111111111', '1.2', 120, '8A', 0.8, 4, 0.9, 'straight', '{"grid": {"t0_seconds": 0.0, "bpm_seed": 120}}', true),
('44444444-4444-4444-4444-444444444444', 'otomix', '22222222-2222-2222-2222-222222222222', '1.2', 128, '9A', 0.7, 3, 0.8, 'straight', '{"grid": {"t0_seconds": 0.0, "bpm_seed": 128}}', true);
