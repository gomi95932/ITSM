import { BadRequestException, Body, ConflictException, Controller, Get, Headers, NotFoundException, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { AuthService, type Identity } from './auth.service.js';
import { Database } from './database.service.js';
import { IntakePolicyService } from './intake-policy.service.js';
import { canAdministerTickets, ROLE_AUTHORIZATION_LOCK } from './role-policy.js';
import type { PoolClient } from 'pg';

type HeadersMap = Record<string,string|undefined>;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

@Controller('admin/system-suggestions')
export class SystemSuggestionsController {
  constructor(private readonly auth:AuthService, private readonly db:Database, private readonly intake:IntakePolicyService) {}

  private identity(h:HeadersMap, write=false) {
    return this.auth.identity({devUser:h['x-dev-user'],cookie:h.cookie,csrf:h['x-csrf-token']},write);
  }

  private async write<T>(actor:Identity,input:Record<string,unknown>,operation:(client:PoolClient)=>Promise<T>) {
    if(!await canAdministerTickets(this.db.pool,actor.id))throw new NotFoundException();
    await this.intake.requireGeneral(actor.id,input,'system-suggestion');
    return this.db.transaction(async client=>{
      await client.query('SELECT pg_advisory_xact_lock_shared($1)',[ROLE_AUTHORIZATION_LOCK]);
      if(!await canAdministerTickets(client,actor.id))throw new NotFoundException();
      return operation(client);
    });
  }

  @Get() async list(@Headers() h:HeadersMap,@Query('page') rawPage?:string) {
    const actor=await this.identity(h);
    const isAdmin=await canAdministerTickets(this.db.pool,actor.id);
    const page=Number(rawPage??1);
    if(!Number.isSafeInteger(page)||page<1||page>100000)throw new BadRequestException();
    const select=`SELECT s.id,s.subject,s.description,s.created_at AS "createdAt",s.outcome,
      s.handled_at AS "handledAt",author.display_name AS "submittedBy",handler.display_name AS "handledBy",
      COALESCE((SELECT json_agg(json_build_object('id',a.id,'name',a.name,'mime',a.mime,'size',a.size,'scanStatus',a.scan_status)
        ORDER BY a.created_at,a.id) FROM suggestion_attachments a WHERE a.suggestion_id=s.id AND a.scan_status IN ('CLEAN','QUARANTINED','SCANNING','UPLOADING')),'[]'::json) AS attachments
      FROM system_suggestions s JOIN employees author ON author.id=s.submitted_by
      LEFT JOIN employees handler ON handler.id=s.handled_by`;
    const result=isAdmin
      ? await this.db.pool.query(`${select} ORDER BY s.created_at DESC,s.id DESC LIMIT 21 OFFSET $1`,[(page-1)*20])
      : await this.db.pool.query(`${select} WHERE s.submitted_by=$1 ORDER BY s.created_at DESC,s.id DESC LIMIT 21 OFFSET $2`,[actor.id,(page-1)*20]);
    return {items:result.rows.slice(0,20),hasMore:result.rows.length>20,isAdmin};
  }

  @Post() async create(@Headers() h:HeadersMap,@Body() body:unknown) {
    const actor=await this.identity(h,true),input=body as Record<string,unknown>;
    if(!input||typeof input!=='object'||Object.keys(input).some(key=>!['id','subject','description','contentClass'].includes(key))
      ||typeof input.id!=='string'||!uuid.test(input.id)||typeof input.subject!=='string'||!input.subject.trim()||input.subject.length>120
      ||typeof input.description!=='string'||!input.description.trim()||input.description.length>2000)
      throw new BadRequestException({code:'INVALID_SYSTEM_SUGGESTION'});
    const id=input.id,subject=input.subject.trim(),description=input.description.trim();
    await this.intake.requireGeneral(actor.id,input,'system-suggestion');
    return this.db.transaction(async client=>{
      const inserted=await client.query(`INSERT INTO system_suggestions(id,submitted_by,subject,description)
        VALUES($1,$2,$3,$4) ON CONFLICT(id) DO NOTHING RETURNING id`,[id,actor.id,subject,description]);
      if(inserted.rowCount) {
        await client.query("INSERT INTO operational_audits(actor_id,action,target_id) VALUES($1,'SYSTEM_SUGGESTION_SUBMITTED',$2)",[actor.id,id]);
      } else {
        const prior=await client.query('SELECT 1 FROM system_suggestions WHERE id=$1 AND submitted_by=$2 AND subject=$3 AND description=$4',[id,actor.id,subject,description]);
        if(!prior.rowCount)throw new ConflictException({code:'SYSTEM_SUGGESTION_CONFLICT'});
      }
      return {id};
    });
  }

  @Post(':id/complete') async complete(@Headers() h:HeadersMap,@Param('id',new ParseUUIDPipe()) id:string,@Body() body:unknown) {
    const actor=await this.identity(h,true),input=body as Record<string,unknown>;
    if(!input||typeof input!=='object'||Object.keys(input).some(key=>!['outcome','contentClass'].includes(key))
      ||typeof input.outcome!=='string'||!input.outcome.trim()||input.outcome.length>1000)
      throw new BadRequestException({code:'INVALID_SYSTEM_SUGGESTION'});
    const outcome=input.outcome.trim();
    return this.write(actor,input,async client=>{
      const row=(await client.query('SELECT outcome,handled_by FROM system_suggestions WHERE id=$1 FOR UPDATE',[id])).rows[0];
      if(!row)throw new NotFoundException();
      if(row.handled_by) {
        if(row.handled_by!==actor.id||row.outcome!==outcome)throw new ConflictException({code:'SYSTEM_SUGGESTION_CONFLICT'});
        return {id};
      }
      await client.query('UPDATE system_suggestions SET outcome=$2,handled_by=$3,handled_at=clock_timestamp() WHERE id=$1',[id,outcome,actor.id]);
      await client.query("INSERT INTO operational_audits(actor_id,action,target_id) VALUES($1,'SYSTEM_SUGGESTION_COMPLETED',$2)",[actor.id,id]);
      return {id};
    });
  }
}
