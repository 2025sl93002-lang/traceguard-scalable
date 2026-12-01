-- risk_db — correlated risk assessments + a short-lived signal buffer

CREATE TABLE IF NOT EXISTS processed_messages (
  message_id   TEXT PRIMARY KEY,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Buffer of recent anomaly signals used to correlate sequences per user+session.
CREATE TABLE IF NOT EXISTS signal_buffer (
  id                     UUID PRIMARY KEY,
  user_id                TEXT        NOT NULL,
  user_role              TEXT        NOT NULL DEFAULT 'unknown',
  session_id             TEXT        NOT NULL,
  application_id         TEXT        NOT NULL,
  type                   TEXT        NOT NULL,
  score                  REAL        NOT NULL,
  severity               TEXT        NOT NULL,
  explanation            TEXT        NOT NULL,
  evidence               JSONB       NOT NULL DEFAULT '{}'::jsonb,
  detected_at            TIMESTAMPTZ NOT NULL,
  contributing_event_ids TEXT[]      NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_buffer_user_session ON signal_buffer (user_id, session_id, detected_at DESC);

CREATE TABLE IF NOT EXISTS assessments (
  id              UUID PRIMARY KEY,
  user_id         TEXT        NOT NULL,
  session_id      TEXT        NOT NULL,
  application_ids TEXT[]      NOT NULL DEFAULT '{}',
  score           INTEGER     NOT NULL,
  severity        TEXT        NOT NULL,
  factors         JSONB       NOT NULL DEFAULT '[]'::jsonb,
  sequence        TEXT[]      NOT NULL DEFAULT '{}',
  evaluated_at    TIMESTAMPTZ NOT NULL,
  should_alert    BOOLEAN     NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS idx_assessments_user ON assessments (user_id, evaluated_at DESC);
CREATE INDEX IF NOT EXISTS idx_assessments_session ON assessments (session_id, evaluated_at DESC);
