CREATE TABLE IF NOT EXISTS guest_workspace (
  token_hash text PRIMARY KEY,
  revision integer NOT NULL DEFAULT 1,
  payload text NOT NULL CHECK (octet_length(payload) <= 350000),
  expires_at timestamptz NOT NULL,
  kind text NOT NULL CHECK (kind IN ('private','quiz'))
);
CREATE INDEX IF NOT EXISTS guest_expiry ON guest_workspace (expires_at);
CREATE TABLE IF NOT EXISTS guest_limits (
  bucket text PRIMARY KEY,
  hits integer NOT NULL,
  reset_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS guest_limits_reset ON guest_limits (reset_at);

CREATE EXTENSION IF NOT EXISTS vector;
CREATE TABLE IF NOT EXISTS sample_passage (
  passage text PRIMARY KEY,
  embedding vector(384) NOT NULL
);
