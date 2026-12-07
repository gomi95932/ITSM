CREATE TABLE admin_configuration_changes (
  id uuid PRIMARY KEY,
  module text NOT NULL CHECK(module IN ('priority','calendar','operations')),
  actor_id text NOT NULL REFERENCES employees(id),
  previous_version integer NOT NULL CHECK(previous_version>0),
  applied_version integer NOT NULL CHECK(applied_version=previous_version+1),
  reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(module,applied_version)
);
CREATE TRIGGER admin_configuration_changes_immutable BEFORE UPDATE OR DELETE ON admin_configuration_changes
  FOR EACH ROW EXECUTE FUNCTION reject_request_catalog_version_change();
CREATE INDEX admin_configuration_changes_search_time ON admin_configuration_changes(created_at DESC,id DESC);
CREATE TRIGGER priority_policy_versions_immutable BEFORE UPDATE OR DELETE ON priority_policy_versions
  FOR EACH ROW EXECUTE FUNCTION reject_request_catalog_version_change();

ALTER VIEW operation_log_entries RENAME TO operation_log_entries_before_admin_configuration;
CREATE VIEW operation_log_entries AS
SELECT * FROM operation_log_entries_before_admin_configuration
UNION ALL
SELECT 'admin-config:'||a.id,a.module,a.actor_id,a.id::text,
  CASE a.module WHEN 'priority' THEN '分级与时限' WHEN 'calendar' THEN '服务日历' ELSE '厂区与服务时限' END,
  'APPLIED','APPLIED',a.reason,a.created_at,'admin_configuration_changes',a.id::text,a.id::text,
  jsonb_build_object('version',a.previous_version,'config',COALESCE(p.config,s.config,o.config)),
  jsonb_build_object('version',a.applied_version,'config',COALESCE(p2.config,s2.config,o2.config)),NULL
FROM admin_configuration_changes a
LEFT JOIN priority_policy_versions p ON a.module='priority' AND p.version=a.previous_version
LEFT JOIN priority_policy_versions p2 ON a.module='priority' AND p2.version=a.applied_version
LEFT JOIN sla_calendars s ON a.module='calendar' AND s.version=a.previous_version
LEFT JOIN sla_calendars s2 ON a.module='calendar' AND s2.version=a.applied_version
LEFT JOIN operations_versions o ON a.module='operations' AND o.version=a.previous_version
LEFT JOIN operations_versions o2 ON a.module='operations' AND o2.version=a.applied_version;
