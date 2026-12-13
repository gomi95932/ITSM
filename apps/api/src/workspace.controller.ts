import { BadRequestException, Body, Controller, Get, Header, Headers, HttpCode, NotFoundException, Param, Post } from '@nestjs/common';
import type { AccessAnswer, CatalogItem } from '@itsm/contracts';
import {serviceHoursNotice} from '@itsm/contracts';
import { AuthService } from './auth.service.js';
import { Database } from './database.service.js';
import { IntakePolicyService } from './intake-policy.service.js';
import { ROLE_AUTHORIZATION_LOCK, ROLE_EFFECTIVE_SQL } from './role-policy.js';
import { requestIntakePolicy } from './request-intake-policy.js';
import { VoiceAsrService } from './voice-asr.service.js';
import { voiceCandidate } from './voice-catalog.js';
import { applyIntakeSuggestion, IntakeInterpreterService, type IntakeCandidate } from './intake-interpreter.service.js';
import { initialCatalogPath } from './catalog-navigation-policy.js';
import {currentCatalogTree,directoryState} from './catalog-tree-store.js';
import {createHash} from 'node:crypto';
import {IntakeAssistService,assistInput,assistText,assistCandidate,assistLimits,type AssistContext} from './intake-assist.service.js';
type H = Record<string,string | undefined>;
const auth = (h: H) => ({ devUser: h['x-dev-user'], cookie: h.cookie, csrf: h['x-csrf-token'] });

@Controller()
export class WorkspaceController {
  constructor(private readonly db: Database, private readonly identity: AuthService, private readonly intake: IntakePolicyService, private readonly voice: VoiceAsrService, private readonly interpreter: IntakeInterpreterService, private readonly assist: IntakeAssistService=new IntakeAssistService()) {}
  @Get('intake-policy') async intakePolicy(@Headers() h: H) {
    await this.identity.identity(auth(h));
    return this.intake.config();
  }
  @Get('service-hours') @Header('Cache-Control','no-store') async serviceHours(@Headers() h:H){
    await this.identity.identity(auth(h));
    const {config,version,clock}=(await this.db.pool.query('SELECT config,version,now() AS clock FROM sla_calendars ORDER BY version DESC LIMIT 1')).rows[0];
    return {version,...serviceHoursNotice(clock,config)};
  }
  @Get('catalog') async catalog(@Headers() h: H) {
    const actor = await this.identity.identity(auth(h));
    const client=await this.db.pool.connect();
    try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const result = await client.query(`WITH actor_access AS (SELECT EXISTS(
      SELECT 1 FROM role_bindings r WHERE r.employee_id=$1 AND r.role_code='PLATFORM_ADMIN'
        AND ${ROLE_EFFECTIVE_SQL}) AS is_admin)
      SELECT c.*,a.is_admin,v.snapshot,n.path AS navigation_path,n."sortOrder" AS navigation_order,
        (SELECT r."systemId" FROM service_position_routes r WHERE r."serviceCode"=c.code) AS mapped_system_id,
        scope.visible AS scope_visible,
        (SELECT s.name FROM service_position_routes r JOIN business_systems s ON s.id=r."systemId"
          WHERE r."serviceCode"=c.code LIMIT 1) AS system_name
      FROM service_catalog c CROSS JOIN actor_access a LEFT JOIN request_catalog_versions v
      ON v.service_code=c.code AND v.form_version=c.form_version
      LEFT JOIN LATERAL (SELECT item->'path' AS path,(item->>'sortOrder')::integer AS "sortOrder"
        FROM jsonb_array_elements((SELECT config FROM catalog_navigation_versions ORDER BY version DESC LIMIT 1)) item
        WHERE item->>'serviceCode'=c.code) n ON true
      CROSS JOIN LATERAL (SELECT (c.visible_groups='[]'::jsonb OR EXISTS
        (SELECT 1 FROM group_memberships WHERE employee_id=$1 AND c.visible_groups ? group_id))
        AND service_site_visible(c.code,$1) AS visible) scope
      WHERE a.is_admin OR (c.published AND scope.visible)
      ORDER BY COALESCE(n."sortOrder",c.sort_order),c.code`,[actor.id]);
    const tree=await currentCatalogTree(client);
    const items=result.rows.filter(r=>r.is_admin||!directoryState(tree,r.code,r.mapped_system_id).reason).map<CatalogItem>(r => {
      const directory=directoryState(tree,r.code,r.mapped_system_id);
      const ready=['INC','GEN'].includes(r.type)||(r.type==='REQ'&&(
        !r.snapshot?.approval?.steps?.length
        || !!requestIntakePolicy(process.env,r.code,r.form_version)));
      const unavailableReason=!r.published?'UNPUBLISHED':directory.reason??(!r.scope_visible?'OUT_OF_SCOPE':!ready?'NOT_READY':undefined);
      return {code:r.code,name:r.name || r.code,description:r.description,type:r.type,formVersion:r.form_version,fields:r.field_schema,
        navigation:directory.navigation,navigationPath:tree?directory.navigation?.path.map(n=>n.name)??[]:r.navigation_path??initialCatalogPath(r.code,r.system_name),navigationOrder:r.navigation_order??r.sort_order,
        published:r.published,available:!unavailableReason,unavailableReason,
        maxValidityDays:r.type==='REQ'?r.snapshot?.maxValidityDays??null:null};
    });
    await client.query('COMMIT');
    return {items};
    } catch(error){await client.query('ROLLBACK');throw error;}
    finally{client.release();}
  }
  @Get('support-groups') async groups(@Headers() h: H) {
    const actor = await this.identity.identity(auth(h)); if (!actor.groups.length&&!actor.canManageRouting&&!actor.canCoordinate) throw new NotFoundException();
    return { items: (await this.db.pool.query('SELECT id,name FROM support_groups WHERE enabled ORDER BY name')).rows };
  }
  @Get('support-groups/:id/members') async members(@Headers() h: H,@Param('id') id: string) {
    const actor = await this.identity.identity(auth(h)); if (!actor.groups.length&&!actor.canManageRouting&&!actor.canCoordinate) throw new NotFoundException();
    if (!(await this.db.pool.query('SELECT id FROM support_groups WHERE id=$1 AND enabled',[id])).rowCount) throw new NotFoundException();
    return { items:(await this.db.pool.query(`SELECT e.id,e.display_name AS name FROM employees e
      JOIN group_memberships m ON m.employee_id=e.id WHERE m.group_id=$1 AND e.active ORDER BY e.display_name,e.id`,[id])).rows };
  }
  @Get('notifications') async notifications(@Headers() h: H) {
    const actor = await this.identity.identity(auth(h)); if (!actor.groups.length&&!actor.canManageRouting) throw new NotFoundException();
    const result = await this.db.pool.query(`SELECT d.id,d.state,d.attempts,d.last_error AS "lastError",d.updated_at AS "updatedAt",t.number,
      (d.state='DEAD' AND EXISTS(SELECT 1 FROM role_bindings r WHERE r.employee_id=$2 AND r.group_id=t.owner_group_id
        AND r.role_code IN ('DISPATCHER','GROUP_LEAD') AND ${ROLE_EFFECTIVE_SQL})) AS "canRetry"
      FROM notification_deliveries d JOIN outbox_events o ON o.id=d.outbox_id JOIN tickets t ON t.id=o.ticket_id
      WHERE ($3::boolean OR t.owner_group_id=ANY($1::text[])) AND ($3::boolean OR staff_site_access(t.service_routing_snapshot,$2,t.owner_group_id))
      ORDER BY (d.state='REVIEW_REQUIRED') DESC,d.updated_at DESC,d.id LIMIT 100`,[actor.groups,actor.id,!!actor.canManageRouting]);
    return { mode: process.env.NOTIFICATION_MODE ?? 'disabled', items:result.rows };
  }
  @Get('routing-alerts') async routingAlerts(@Headers() h: H) {
    const actor = await this.identity.identity(auth(h));
    const result = await this.db.pool.query(`SELECT t.id AS "ticketId",t.number,a.owner_group_id AS "ownerGroupId",
      g.name AS "ownerGroupName",a.reason,a.opened_at AS "openedAt"
      FROM ticket_routing_alerts a JOIN tickets t ON t.id=a.ticket_id
      JOIN support_groups g ON g.id=a.owner_group_id
      WHERE a.resolved_at IS NULL AND staff_site_access(t.service_routing_snapshot,$1,t.owner_group_id) AND (
        EXISTS(SELECT 1 FROM role_bindings r WHERE r.employee_id=$1 AND r.role_code='PLATFORM_ADMIN'
          AND ${ROLE_EFFECTIVE_SQL}) OR
        EXISTS(SELECT 1 FROM role_bindings r WHERE r.employee_id=$1 AND r.group_id=a.owner_group_id
          AND r.role_code IN ('DISPATCHER','GROUP_LEAD') AND ${ROLE_EFFECTIVE_SQL}))
      ORDER BY a.opened_at,a.ticket_id LIMIT 100`,[actor.id]);
    return { items:result.rows };
  }
  @Post('notifications/:id/retry') @HttpCode(200) async retry(@Headers() h: H,@Param('id') id: string) {
    const actor = await this.identity.identity(auth(h),true); if (!actor.groups.length) throw new NotFoundException();
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(id)) throw new NotFoundException();
    return this.db.transaction(async client => {
      await client.query('SELECT pg_advisory_xact_lock_shared($1)',[ROLE_AUTHORIZATION_LOCK]);
      const result = await client.query(`UPDATE notification_deliveries d SET
        state=CASE WHEN d.provider_task_id IS NOT NULL THEN 'SENDING' ELSE 'PENDING' END,
        attempts=0,next_at=now(),last_error=NULL,updated_at=now()
        FROM outbox_events o,tickets t WHERE d.id=$1 AND d.outbox_id=o.id AND o.ticket_id=t.id AND t.owner_group_id=ANY($2::text[])
        AND staff_site_access(t.service_routing_snapshot,$3,t.owner_group_id)
        AND d.state='DEAD' AND EXISTS(SELECT 1 FROM role_bindings r WHERE r.employee_id=$3 AND r.group_id=t.owner_group_id
          AND r.role_code IN ('DISPATCHER','GROUP_LEAD') AND ${ROLE_EFFECTIVE_SQL}) RETURNING d.id`,[id,actor.groups,actor.id]);
      if (!result.rowCount) throw new NotFoundException();
      await client.query('INSERT INTO operational_audits(actor_id,action,target_id) VALUES ($1,$2,$3)',[actor.id,'NOTIFICATION_RETRY',id]);
      return { ok:true };
    });
  }
  @Get('voice/config') async voiceConfig(@Headers() h: H) {
    await this.identity.identity(auth(h));
    return this.voice.config();
  }
  @Post('voice/transcribe') @HttpCode(200) async transcribe(@Headers() h: H,@Body() body: unknown) {
    const actor = await this.identity.identity(auth(h),true); await this.rateLimit(actor.id);
    // Configuration stays closed until the operator records approval for the internal audio boundary.
    if(!this.voice.config().recordingEnabled)return this.voice.transcribe(body);
    const b=body as Record<string,unknown>;
    if(!b||typeof b!=='object'||Array.isArray(b))throw new BadRequestException({code:'INVALID_AUDIO'});
    await this.intake.requireGeneral(actor.id,{contentClass:b.contentClass},'voice-transcribe');
    const result=await this.voice.transcribe(body);
    await this.intake.requireGeneral(actor.id,{contentClass:'GENERAL',text:result.text},'voice-transcribe');
    await this.identity.identity(auth(h),true);
    return result;
  }
  private async rateLimit(employee: string) {
    const result = await this.db.pool.query(`INSERT INTO intake_rate_limits(employee_id,bucket,count) VALUES ($1,date_trunc('minute',now()),1)
      ON CONFLICT(employee_id,bucket) DO UPDATE SET count=intake_rate_limits.count+1 RETURNING count`,[employee]);
    if (result.rows[0].count > 10) throw new BadRequestException({ code:'INTAKE_RATE_LIMITED' });
  }
  @Post('intake/interpret') @HttpCode(200) async textIntake(@Headers() h:H,@Body() body:unknown) {
    return this.createDraft(h,body,'text');
  }
  @Get('intake/assist-config') async assistConfig(@Headers() h:H){
    await this.identity.identity(auth(h));return this.assist.config();
  }
  @Post('intake/assist') @HttpCode(200) async assistIntake(@Headers() h:H,@Body() body:unknown){
    const actor=await this.identity.identity(auth(h),true);await this.rateLimit(actor.id);
    const input=assistInput(body);
    const inputHash=createHash('sha256').update(JSON.stringify([input.text,input.ocrText,input.images])).digest('hex');
    let context:AssistContext={round:0,answers:{}};
    if(input.parentDraftId){
      const parent=await this.db.pool.query(`SELECT candidate FROM voice_drafts WHERE id=$1 AND employee_id=$2
        AND expires_at>now() AND ticket_id IS NULL`,[input.parentDraftId,actor.id]);
      const previous=parent.rows[0]?.candidate;
      const questions=previous?.questions as {id:string;options?:{value:string}[]}[]|undefined;
      const answers=input.answers??{};
      if(!previous?.assist||previous.assist.inputHash!==inputHash||previous.round>=assistLimits.maxRounds||!questions?.length||
        Object.keys(answers).length!==questions.length||questions.some(q=>!answers[q.id]||(q.options&&!q.options.some(o=>o.value===answers[q.id])))){
        throw new BadRequestException({code:'INTAKE_CONTEXT_EXPIRED'});
      }
      context={round:previous.round+1,answers:{...previous.assist.answers,...answers}};
    }
    const text=assistText(input,context);
    await this.intake.requireGeneral(actor.id,{contentClass:'GENERAL',text},'text-interpret');
    const visible=await this.catalog(h);
    const suggestion=await this.assist.suggest(input,context,visible.items);
    await this.identity.identity(auth(h),true);
    const current=await this.catalog(h);
    let candidate;
    try{candidate=assistCandidate(suggestion,input,context,current.items);}
    catch{candidate=assistCandidate(undefined,input,context,current.items);}
    await this.intake.requireGeneral(actor.id,{contentClass:'GENERAL',candidate},'text-interpret');
    const draft=await this.db.pool.query('INSERT INTO voice_drafts(employee_id,candidate) VALUES ($1,$2) RETURNING id,expires_at AS "expiresAt"',
      [actor.id,JSON.stringify({...candidate,channel:'multimodal',assist:{inputHash,answers:context.answers}})]);
    return {...draft.rows[0],candidate};
  }
  @Post('intake/feedback') @HttpCode(200) async matchFeedback(@Headers() h:H,@Body() body:unknown){
    const actor=await this.identity.identity(auth(h),true);await this.rateLimit(actor.id);
    const b=body as Record<string,unknown>;
    if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(k=>!['draftId','outcome','selectedServiceCode'].includes(k))||
      typeof b.draftId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(b.draftId)||
      !['ACCEPTED','CHANGED','NO_MATCH'].includes(String(b.outcome))||
      (b.outcome==='NO_MATCH'?b.selectedServiceCode!==null:typeof b.selectedServiceCode!=='string'))throw new BadRequestException({code:'INVALID_INTAKE_FEEDBACK'});
    const current=await this.catalog(h);
    const selected=current.items.find(i=>i.available&&i.published!==false&&i.code===b.selectedServiceCode);
    if(b.outcome!=='NO_MATCH'&&!selected)throw new BadRequestException({code:'INVALID_INTAKE_FEEDBACK'});
    return this.db.transaction(async client=>{
      const result=await client.query(`SELECT candidate FROM voice_drafts WHERE id=$1 AND employee_id=$2
        AND expires_at>now() AND ticket_id IS NULL FOR UPDATE`,[b.draftId,actor.id]);
      const candidate=result.rows[0]?.candidate;
      if(!candidate)throw new NotFoundException({code:'DRAFT_EXPIRED'});
      if(b.outcome==='ACCEPTED'&&candidate.serviceCode!==selected?.code||b.outcome==='CHANGED'&&candidate.serviceCode===selected?.code)throw new BadRequestException({code:'INVALID_INTAKE_FEEDBACK'});
      await client.query(`INSERT INTO intake_match_feedback(draft_id,employee_id,outcome,suggested_service_code,selected_service_code,selected_form_version,interpreter)
        VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(draft_id) DO UPDATE SET outcome=EXCLUDED.outcome,
        selected_service_code=EXCLUDED.selected_service_code,selected_form_version=EXCLUDED.selected_form_version`,
        [b.draftId,actor.id,b.outcome,candidate.serviceCode??null,selected?.code??null,selected?.formVersion??null,candidate.interpreter??'local-catalog']);
      return {ok:true};
    });
  }
  @Post('voice/interpret') @HttpCode(200) async interpret(@Headers() h: H,@Body() body: unknown) {
    return this.createDraft(h,body,'voice');
  }
  private async createDraft(h:H,body:unknown,channel:'text'|'voice') {
    const actor = await this.identity.identity(auth(h),true); await this.rateLimit(actor.id);
    const b = body as Record<string,unknown>;
    const keys=channel==='text'?['text','contentClass','answer']:['text','contentClass'];
    if (!b || typeof b !== 'object' || Array.isArray(b) || Object.keys(b).some(k => !keys.includes(k)) || typeof b.text !== 'string' || !b.text.trim() || b.text.length > 4000 ||
      (b.answer!==undefined && !['EXISTING','NEW','UNSURE'].some(answer=>answer===b.answer))) throw new BadRequestException({ code:'INVALID_TRANSCRIPT' });
    const policyChannel=channel==='text'?'text-interpret':'voice-interpret';
    await this.intake.requireGeneral(actor.id, b, policyChannel);
    const visible=await this.catalog(h);
    const text=b.text.trim();
    const candidate=channel==='text'?voiceCandidate(text,visible.items,b.answer as AccessAnswer|undefined):await this.voiceDraft(h,text,visible.items);
    await this.intake.requireGeneral(actor.id,{contentClass:'GENERAL',candidate},policyChannel);
    const draft = await this.db.pool.query('INSERT INTO voice_drafts(employee_id,candidate) VALUES ($1,$2) RETURNING id,expires_at AS "expiresAt"',[actor.id,JSON.stringify({...candidate,channel})]);
    return { ...draft.rows[0],candidate };
  }
  private async voiceDraft(h:H,text:string,items:CatalogItem[]):Promise<Omit<IntakeCandidate,'recommendation'>> {
    let candidate=await this.interpreter.interpret(text,items);
    await this.identity.identity(auth(h),true);
    const current=await this.catalog(h);
    // The model call can outlive a catalog publication or identity change.
    if(candidate.interpreter==='internal-model') {
      try {candidate=applyIntakeSuggestion({serviceCode:candidate.serviceCode,subject:candidate.subject,fields:candidate.fields,confidence:candidate.confidence!,...(candidate.priorityEvidence?{priorityEvidence:candidate.priorityEvidence}:{})},text,current.items);}
      catch {candidate={...voiceCandidate(text,current.items),fallbackReason:'INTAKE_UNAVAILABLE'};}
    } else candidate={...voiceCandidate(text,current.items),...(candidate.fallbackReason?{fallbackReason:candidate.fallbackReason}:{}),
      ...(candidate.fallbackReason==='INTAKE_LOW_CONFIDENCE'?{serviceCode:null,fields:{},missingFields:['impact','urgency','serviceCode']}: {})};
    const {recommendation:_,...voice}=candidate;
    return voice;
  }
}
