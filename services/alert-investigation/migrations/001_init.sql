-- alerts_db — security alerts with embedded evidence timeline

CREATE TABLE IF NOT EXISTS processed_messages (
  message_id   TEXT PRIMARY KEY,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS alerts (
  id                 UUID PRIMARY KEY,
  risk_assessment_id TEXT        NOT NULL,
  user_id            TEXT        NOT NULL,
  user_role          TEXT        NOT NULL DEFAULT 'unknown',
  application_ids    TEXT[]      NOT NULL DEFAULT '{}',
  severity           TEXT        NOT NULL,
  risk_score         INTEGER     NOT NULL,
  status             TEXT        NOT NULL DEFAULT 'NEW',
  title              TEXT        NOT NULL,
  reason             TEXT        NOT NULL,
  evidence           JSONB       NOT NULL DEFAULT '{}'::jsonb,
  timeline           JSONB       NOT NULL DEFAULT '[]'::jsonb,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_alerts_created ON alerts (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_alerts_status ON alerts (status);
CREATE INDEX IF NOT EXISTS idx_alerts_severity ON alerts (severity);
CREATE INDEX IF NOT EXISTS idx_alerts_user ON alerts (user_id);

-- Prevent duplicate alerts for the same risk assessment (idempotent creation).
CREATE UNIQUE INDEX IF NOT EXISTS uq_alerts_risk ON alerts (risk_assessment_id);
