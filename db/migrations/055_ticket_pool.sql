CREATE OR REPLACE FUNCTION ticket_triage_access(target uuid,employee text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS(SELECT 1 FROM ticket_triage_responsibilities r JOIN tickets t ON t.id=r.ticket_id
    JOIN employees e ON e.id=r.coordinator_id AND e.active
    WHERE r.ticket_id=target AND r.coordinator_id=employee AND r.stage IN ('PRIMARY','BACKUP')
      AND t.assignee_id IS NULL AND t.pending_assignee_id IS NULL
      AND t.status IN ('QUEUED','IN_PROGRESS','WAITING_USER','WAITING_VENDOR'));
$$;

CREATE INDEX ticket_responsibility_by_assignee
  ON ticket_responsibility_history(assignee_id,ticket_id) INCLUDE (owner_group_id)
  WHERE assignee_id IS NOT NULL;

UPDATE tickets SET assignment_due_at=clock_timestamp()+interval '1 hour'
WHERE assignment_kind='HANDOVER' AND assignment_due_at IS NULL;
