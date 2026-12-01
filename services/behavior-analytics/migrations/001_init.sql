-- analytics_db — behavioral baselines + detected anomaly signals

CREATE TABLE IF NOT EXISTS processed_messages (
  message_id   TEXT PRIMARY KEY,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS seen_events (
  event_id       UUID PRIMARY KEY,
  user_id        TEXT        NOT NULL,
  application_id TEXT        NOT NULL,
  session_id     TEXT        NOT NULL,
  event_type     TEXT        NOT NULL,
  resource       TEXT        NOT NULL,
  occurred_at    TIMESTAMPTZ NOT NULL,
  metadata       JSONB       NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_seen_user_time ON seen_events (user_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS profiles (
  user_id            TEXT PRIMARY KEY,
  user_role          TEXT        NOT NULL,
  first_seen         TIMESTAMPTZ NOT NULL,
  last_seen          TIMESTAMPTZ NOT NULL,
  total_events       INTEGER     NOT NULL DEFAULT 0,
  active_hours       INTEGER[]   NOT NULL DEFAULT '{}',
  known_resources    TEXT[]      NOT NULL DEFAULT '{}',
  known_applications TEXT[]      NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS anomalies (
  id                     UUID PRIMARY KEY,
  user_id                TEXT        NOT NULL,
  user_role              TEXT        NOT NULL DEFAULT 'unknown',
  application_id         TEXT        NOT NULL,
  session_id             TEXT        NOT NULL,
  type                   TEXT        NOT NULL,
  score                  REAL        NOT NULL,
  severity               TEXT        NOT NULL,
  explanation            TEXT        NOT NULL,
  evidence               JSONB       NOT NULL DEFAULT '{}'::jsonb,
  detected_at            TIMESTAMPTZ NOT NULL,
  contributing_event_ids TEXT[]      NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_anomalies_user ON anomalies (user_id, detected_at DESC);
CREATE INDEX IF NOT EXISTS idx_anomalies_time ON anomalies (detected_at DESC);
