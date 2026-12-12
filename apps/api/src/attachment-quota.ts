import { ConflictException } from '@nestjs/common';
import type { PoolClient } from 'pg';

const MiB=1024*1024;
type Usage={count:number;total:string;daily:string;attempts:number};
export function checkAttachmentQuota(usage:Usage,size:number){
  if(usage.count>=100||Number(usage.total)+size>500*MiB||Number(usage.daily)+size>100*MiB)
    throw new ConflictException({code:'ATTACHMENT_QUOTA_EXCEEDED'});
  if(usage.attempts>=120)throw new ConflictException({code:'INTAKE_RATE_LIMITED'});
}

// Called under the parent and uploader locks. Failed attempts count toward rate, not storage reservations.
export async function requireAttachmentQuota(client:PoolClient,kind:'ticket'|'suggestion',parent:string,actor:string,size:number){
  const [table,column]=kind==='ticket'?['attachments','ticket_id']:['suggestion_attachments','suggestion_id'];
  const active=`((scan_status='PENDING' AND expires_at>clock_timestamp()) OR scan_status IN ('UPLOADING','SCANNING','CLEAN','QUARANTINED'))`;
  const usage=await client.query<Usage>(`SELECT count(*)::int AS count,coalesce(sum(size),0)::text AS total,
    (SELECT coalesce(sum(size),0)::text FROM ${table} WHERE uploader_id=$2 AND created_at>now()-interval '24 hours' AND ${active}) AS daily,
    (SELECT count(*)::int FROM ${table} WHERE uploader_id=$2 AND created_at>now()-interval '1 hour') AS attempts
    FROM ${table} WHERE ${column}=$1 AND ${active}`,[parent,actor]);
  checkAttachmentQuota(usage.rows[0],size);
}
