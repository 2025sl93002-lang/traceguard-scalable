-- ingestion_db — canonical normalized events
CREATE TABLE IF NOT EXISTS events (
  event_id       UUID PRIMARY KEY,
  schema_version TEXT        NOT NULL,
  occurred_at    TIMESTAMPTZ NOT NULL,
  application_id TEXT        NOT NULL,
  user_id        TEXT        NOT NULL,
  user_role      TEXT        NOT NULL,
  session_id     TEXT        NOT NULL,
  event_type     TEXT        NOT NULL,
  action         TEXT        NOT NULL,
  resource       TEXT        NOT NULL,
  resource_type  TEXT        NOT NULL,
  source         TEXT        NOT NULL,
  correlation_id TEXT,
  metadata       JSONB       NOT NULL DEFAULT '{}'::jsonb,
  ingested_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_events_ingested_at ON events (ingested_at DESC);
CREATE INDEX IF NOT EXISTS idx_events_application ON events (application_id);
CREATE INDEX IF NOT EXISTS idx_events_user ON events (user_id);
