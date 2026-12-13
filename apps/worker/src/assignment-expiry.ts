import type {Pool,PoolClient} from 'pg';
import {setTimeout as delay} from 'node:timers/promises';
import {advanceAutomaticDispatch,ensureTriage} from '@itsm/workflow';
import {isServiceTime} from '@itsm/contracts';

type RecordExpiry=(client:PoolClient,row:any,action:string,detail:object,from:string,to:string,previous?:any)=>Promise<void>;

export async function expireAssignments(db:Pool,record:RecordExpiry){
  for(const pause of [0,250,1000]){
    if(pause)await delay(pause);
    const client=await db.connect();
    try{
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock_shared(71820512)');
      const rows=await client.query(`SELECT * FROM tickets WHERE pending_assignee_id IS NOT NULL
        AND NOT EXISTS(SELECT 1 FROM automatic_dispatch_runs r WHERE r.ticket_id=tickets.id AND r.state IN ('WAITING','OFFERED'))
        AND assignment_due_at<=now() AND status NOT IN ('CLOSED','CANCELLED','REJECTED')
        ORDER BY assignment_due_at,id LIMIT 100 FOR UPDATE SKIP LOCKED`);
      const current=(await client.query('SELECT config,clock_timestamp() AS clock FROM sla_calendars ORDER BY version DESC LIMIT 1')).rows[0];
      if(!isServiceTime(current.clock,current.config)){await client.query('COMMIT');break;}
      for(const row of rows.rows){
        if(await advanceAutomaticDispatch(client,row.id))continue;
        const updated=await client.query(`UPDATE tickets SET pending_group_id=NULL,pending_assignee_id=NULL,
          assignment_kind=NULL,assignment_state='EXPIRED',assignment_due_at=NULL,assignment_offered_at=NULL,
          assignment_policy_version_id=NULL,pending_classification=NULL,
          assignee_id=CASE WHEN assignment_kind='HANDOVER' THEN NULL ELSE assignee_id END,
          version=version+1,updated_at=now() WHERE id=$1 RETURNING *`,[row.id]);
        await record(client,updated.rows[0],'ASSIGNMENT_EXPIRED',{
          reason:'CANDIDATE_DID_NOT_ACCEPT',assignmentKind:row.assignment_kind,
          oldAssigneeId:row.assignee_id,
          targetServiceCode:row.pending_classification?.serviceCode,
          targetGroupId:row.pending_group_id,targetAssigneeId:row.pending_assignee_id,
          assignmentPolicyVersionId:row.assignment_policy_version_id,assignmentDueAt:row.assignment_due_at,
        },row.status,row.status,row);
        await ensureTriage(client,row.id,'ASSIGNMENT_EXPIRED');
      }
      const remaining=await client.query(`SELECT EXISTS(SELECT 1 FROM tickets WHERE pending_assignee_id IS NOT NULL
        AND NOT EXISTS(SELECT 1 FROM automatic_dispatch_runs r WHERE r.ticket_id=tickets.id AND r.state IN ('WAITING','OFFERED'))
        AND assignment_due_at<=now() AND status NOT IN ('CLOSED','CANCELLED','REJECTED')) AS pending`);
      await client.query('COMMIT');
      if(!remaining.rows[0].pending)break;
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
  }
}
