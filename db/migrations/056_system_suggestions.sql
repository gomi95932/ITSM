CREATE TABLE system_suggestions (
  id uuid PRIMARY KEY,
  submitted_by text NOT NULL REFERENCES employees(id),
  subject text NOT NULL CHECK(length(trim(subject)) BETWEEN 1 AND 120),
  description text NOT NULL CHECK(length(trim(description)) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  handled_by text REFERENCES employees(id),
  handled_at timestamptz,
  outcome text CHECK(length(trim(outcome)) BETWEEN 1 AND 1000),
  CHECK ((handled_by IS NULL AND handled_at IS NULL AND outcome IS NULL)
      OR (handled_by IS NOT NULL AND handled_at IS NOT NULL AND outcome IS NOT NULL))
);
CREATE INDEX system_suggestions_recent ON system_suggestions(created_at DESC,id DESC);
