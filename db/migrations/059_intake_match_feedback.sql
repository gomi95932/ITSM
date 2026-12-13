CREATE TABLE intake_match_feedback (
  -- Drafts expire after 30 minutes. Keep aggregate feedback independently of draft cleanup.
  draft_id uuid PRIMARY KEY,
  employee_id text NOT NULL REFERENCES employees(id),
  outcome text NOT NULL CHECK (outcome IN ('ACCEPTED','CHANGED','NO_MATCH')),
  suggested_service_code text,
  selected_service_code text,
  selected_form_version integer,
  interpreter text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((outcome='NO_MATCH' AND selected_service_code IS NULL AND selected_form_version IS NULL)
    OR (outcome IN ('ACCEPTED','CHANGED') AND selected_service_code IS NOT NULL AND selected_form_version IS NOT NULL))
);
CREATE INDEX intake_match_feedback_created ON intake_match_feedback(created_at);
