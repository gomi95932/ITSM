CREATE TABLE suggestion_attachments (
  id uuid PRIMARY KEY,
  suggestion_id uuid NOT NULL REFERENCES system_suggestions(id),
  object_key text NOT NULL UNIQUE CHECK (object_key = id::text || '.suggestion.blob'),
  name text NOT NULL,
  sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  mime text NOT NULL,
  size integer NOT NULL CHECK (size > 0 AND size <= 20971520),
  uploader_id text NOT NULL REFERENCES employees(id),
  scan_status text NOT NULL DEFAULT 'PENDING' CHECK
    (scan_status IN ('PENDING','UPLOADING','SCANNING','CLEAN','QUARANTINED','FAILED')),
  upload_key text NOT NULL,
  request_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  scanned_at timestamptz,
  scanner_version text,
  failure_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(uploader_id,upload_key)
);
CREATE INDEX suggestion_attachments_suggestion ON suggestion_attachments(suggestion_id,created_at);
CREATE INDEX suggestion_attachments_daily ON suggestion_attachments(uploader_id,created_at);

CREATE TABLE suggestion_attachment_audits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attachment_id uuid NOT NULL REFERENCES suggestion_attachments(id),
  actor_id text NOT NULL REFERENCES employees(id),
  action text NOT NULL CHECK (action IN ('RESERVED','UPLOADED','CLEAN','QUARANTINED','FAILED','DOWNLOAD_GRANTED','DOWNLOADED')),
  request_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX suggestion_attachment_audits_object ON suggestion_attachment_audits(attachment_id,created_at);
