import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import type {CatalogItem} from '@itsm/contracts';
import {assistCandidate,assistConfiguration,assistInput,assistText,IntakeAssistService,requestAssistSuggestion,validateAssistSuggestion,type AssistSuggestion} from './intake-assist.service.js';
import {WorkspaceController} from './workspace.controller.js';
import type {Database} from './database.service.js';
import type {AuthService} from './auth.service.js';
import {IntakePolicyService} from './intake-policy.service.js';
import type {VoiceAsrService} from './voice-asr.service.js';
import {IntakeInterpreterService} from './intake-interpreter.service.js';
import * as scanner from './attachment-scanner.js';
import * as thumbnails from './suggestion-thumbnail.js';

const catalog:CatalogItem[]=[
  {code:'INC-PC',name:'电脑故障',description:'电脑蓝屏',type:'INC',formVersion:1,fields:[],available:true},
  {code:'REQ-ACCESS',name:'ERP权限申请',description:'新开通ERP权限',type:'REQ',formVersion:2,fields:[],available:true},
];
const input={text:'电脑开机蓝屏',ocrText:'STOP CODE',images:[],consent:true as const,contentClass:'GENERAL' as const};
const context={round:0,answers:{}};
const suggestion:AssistSuggestion={serviceCode:'INC-PC',subject:'电脑开机蓝屏',description:'用户反馈电脑开机蓝屏，截图可见停止代码，具体原因待确认。',confidence:0.9,questions:[]};
const approved={ENABLE_INTAKE_MULTIMODAL:'true',INTAKE_MULTIMODAL_DATA_BOUNDARY:'internal-approved',INTAKE_MULTIMODAL_APPROVAL_REF:'test-only',
  INTAKE_MULTIMODAL_ENDPOINT:'https://vision.internal/v1/chat/completions',INTAKE_MULTIMODAL_MODEL:'test-vision',INTAKE_MULTIMODAL_TOKEN:'fixture',
  ENABLE_ATTACHMENTS:'true',ATTACHMENT_STORAGE_APPROVAL_REF:'test-only',ATTACHMENT_SIGNING_KEY:'a'.repeat(64),ATTACHMENT_CLAMD_HOST:'clamd'};
const completion=(value:unknown)=>Response.json({choices:[{finish_reason:'stop',message:{role:'assistant',content:JSON.stringify(value)}}]});
const id='00000000-0000-4000-a000-000000000001';
test('multimodal configuration is closed unless image boundary, model and scanner are complete',()=>{
  assert.equal(assistConfiguration({}),undefined);assert.ok(assistConfiguration(approved));
  for(const key of Object.keys(approved))assert.equal(assistConfiguration({...approved,[key]:''}),undefined,key);
  assert.equal(assistConfiguration({...approved,INTAKE_MULTIMODAL_ENDPOINT:'http://vision.internal/v1/chat/completions'}),undefined);
  assert.equal(assistConfiguration({...approved,INTAKE_MULTIMODAL_ENDPOINT:'https://vision.internal/v1/chat/completions?key=secret'}),undefined);
});
test('image input enforces consent, byte signatures, canonical base64, bounds and known properties',()=>{
  const png=readFileSync(resolve(__dirname,'../../../tests/e2e/intake-zh.png'));
  const image={mimeType:'image/png',data:png.toString('base64')};
  assert.equal(assistInput({...input,images:[image]}).images.length,1);
  for(const value of [null,[],{...input,consent:false},{...input,extra:true},{...input,text:'x'.repeat(4001)},
    {...input,images:[image,image,image]},{...input,images:[{...image,mimeType:'image/jpeg'}]},
    {...input,images:[{...image,data:'a'.repeat(1000004)}]},{...input,images:[{...image,data:'AAAA\n'}]},
    {...input,images:[{...image,data:Buffer.from('not an image').toString('base64')}]},
    {...input,text:'',ocrText:''},{...input,parentDraftId:'bad'},
    {...input,answers:{SYSTEM:'ERP'}},{...input,parentDraftId:id,answers:{action:'approve'}},
    {...input,parentDraftId:id,answers:{SYSTEM:'x'.repeat(301)}}])assert.throws(()=>assistInput(value));
});
test('model output is a strict editable proposal with no commands, fields, hidden service or invalid confidence',()=>{
  assert.deepEqual(validateAssistSuggestion(suggestion,catalog),suggestion);
  for(const value of [null,{...suggestion,action:'ASSIGN'},{...suggestion,fields:{location:'invented'}},
    {...suggestion,serviceCode:'HIDDEN'},{...suggestion,subject:'x'.repeat(81)},{...suggestion,subject:'line\nline'},
    {...suggestion,description:'x'.repeat(4001)},{...suggestion,confidence:NaN},{...suggestion,confidence:1.1},
    {...suggestion,questions:['UNKNOWN']},{...suggestion,questions:['SYSTEM','SYSTEM']}])assert.throws(()=>validateAssistSuggestion(value,catalog));
  assert.throws(()=>validateAssistSuggestion(suggestion,[{...catalog[0],published:false}]));
});
test('combined draft never sets priority, assignment or fields and requires employee confirmation',()=>{
  const result=assistCandidate(suggestion,input,context,catalog);
  assert.equal(result.serviceCode,'INC-PC');assert.equal(result.subject,suggestion.subject);assert.equal(result.description,suggestion.description);
  assert.equal(result.requiresReview,true);assert.equal(result.interpreter,'multimodal');assert.deepEqual(result.fields,{});
  assert.equal(result.recommendation.choices[0].code,'INC-PC');
  assert.equal('priority' in result,false);assert.equal('assigneeId' in result,false);
  assert.equal(assistCandidate({...suggestion,confidence:0.5},input,context,catalog).serviceCode,null);
  assert.equal(assistCandidate(undefined,input,context,catalog).fallbackReason,'INTAKE_UNAVAILABLE');
});
test('access intent asks employee and clarification is bounded to two rounds with no repeated answers',()=>{
  const access={...input,text:'ERP没有访问权限',ocrText:''};
  const first=assistCandidate({...suggestion,serviceCode:'REQ-ACCESS'},access,context,catalog);
  assert.equal(first.serviceCode,null);assert.equal(first.questions[0].id,'ACCESS_HISTORY');
  const followup={round:1,answers:{ACCESS_HISTORY:'EXISTING'}};
  const second=assistCandidate({...suggestion,serviceCode:'REQ-ACCESS',questions:['ACCESS_HISTORY','SYSTEM']},access,followup,catalog);
  assert.equal(second.serviceCode,null);assert.deepEqual(second.questions.map(q=>q.id),['SYSTEM']);
  const last=assistCandidate({...suggestion,questions:['SYSTEM']},input,{round:2,answers:{}},catalog);
  assert.deepEqual(last.questions,[]);assert.equal(last.serviceCode,null);
  assert.match(assistText(access,followup),/以前可以，现在不行/);
});
test('image orchestration scans before decoding, bounds provider concurrency and recovers after failures',async t=>{
  const previous=Object.fromEntries(Object.keys(approved).map(key=>[key,process.env[key]]));
  Object.assign(process.env,approved);
  t.after(()=>{for(const [key,value] of Object.entries(previous)){if(value===undefined)delete process.env[key];else process.env[key]=value;}});
  const image=readFileSync(resolve(__dirname,'../../../tests/e2e/intake-zh.png'));
  const request={...input,images:[{mimeType:'image/png',data:image.toString('base64')}]};
  let clean=true,decodeFails=false,scans=0,decodes=0,calls=0;
  t.mock.method(scanner,'scanAttachment',async()=>{scans++;return {clean,version:'fixture'};});
  t.mock.method(thumbnails,'suggestionThumbnail',async(bytes:Buffer)=>{
    decodes++;assert.deepEqual(bytes,image);assert.ok(scans>=decodes);
    if(decodeFails)throw new Error('invalid image');
    return Buffer.from('sanitized-copy');
  });
  const releases:Array<()=>void>=[];
  t.mock.method(globalThis,'fetch',async(_url:unknown,options?:RequestInit)=>{
    calls++;assert.equal(JSON.parse(options!.body as string).messages[1].content[1].image_url.url,
      `data:image/jpeg;base64,${Buffer.from('sanitized-copy').toString('base64')}`);
    await new Promise<void>(resolve=>releases.push(resolve));throw new Error('private-provider-failure');
  });
  const service=new IntakeAssistService();
  const first=service.suggest(request,context,catalog),second=service.suggest(request,context,catalog);
  assert.equal(await service.suggest(request,context,catalog),undefined);
  for(let i=0;i<10&&releases.length<2;i++)await new Promise<void>(resolve=>setImmediate(resolve));
  assert.equal(calls,2);assert.equal(scans,2);assert.equal(decodes,2);
  releases.splice(0).forEach(release=>release());
  assert.deepEqual(await Promise.all([first,second]),[undefined,undefined]);
  clean=false;assert.equal(await service.suggest(request,context,catalog),undefined);assert.equal(decodes,2);assert.equal(calls,2);
  clean=true;decodeFails=true;assert.equal(await service.suggest(request,context,catalog),undefined);assert.equal(calls,2);
  decodeFails=false;t.mock.method(globalThis,'fetch',async()=>completion(suggestion));
  assert.deepEqual(await service.suggest(request,context,catalog),suggestion);
});
test('approved provider receives sanitized image copies, visible catalog and no tools',async()=>{
  const hidden={...catalog[0],code:'HIDDEN',name:'hidden-sentinel',available:false};
  const image=Buffer.from('sanitized-copy');
  const result=await requestAssistSuggestion(assistConfiguration(approved)!.model,input,context,[...catalog,hidden],[image],async(url,options)=>{
    assert.equal(url,approved.INTAKE_MULTIMODAL_ENDPOINT);assert.equal(options?.redirect,'error');assert.ok(options?.signal);
    const body=JSON.parse(options!.body as string);assert.equal(body.tools,undefined);assert.equal(body.functions,undefined);
    assert.equal(JSON.stringify(body).includes('hidden-sentinel'),false);
    assert.equal(body.messages[1].content[1].image_url.url,`data:image/jpeg;base64,${image.toString('base64')}`);
    assert.equal(JSON.parse(body.messages[1].content[0].text).employeeText,input.text);
    return completion(suggestion);
  });assert.deepEqual(result,suggestion);
});
test('model malformed, oversized, tool-call, truncated and wrong content-type replies are rejected',async()=>{
  for(const response of [Response.json({choices:[]}),Response.json({choices:[{finish_reason:'length',message:{role:'assistant',content:'{}'}}]}),
    Response.json({choices:[{finish_reason:'stop',message:{role:'assistant',content:JSON.stringify(suggestion),tool_calls:[]}}]}),
    new Response('x'.repeat(24001),{headers:{'Content-Type':'application/json'}}),new Response('{}'),completion({...suggestion,action:'APPROVE'})]){
    await assert.rejects(()=>requestAssistSuggestion(assistConfiguration(approved)!.model,input,context,catalog,[],async()=>response));
  }
});
function fixture(options:{revoke?:boolean;changed?:boolean;output?:AssistSuggestion;parent?:unknown;candidate?:unknown}={}){
  let checks=0,catalogChecks=0,modelCalls=0;
  const writes:unknown[][]=[];
  const query=async(sql:string,params:unknown[]=[])=>{
    if(sql.includes('INSERT INTO intake_rate_limits'))return {rows:[{count:1}]};
    if(sql.includes('SELECT candidate FROM voice_drafts'))return {rows:options.parent||options.candidate?[{candidate:options.parent??options.candidate}]:[]};
    if(sql.startsWith('INSERT'))writes.push([sql,params]);
    return {rows:[{id,expiresAt:'2099-01-01'}]};
  };
  const db={pool:{query},transaction:async(fn:(client:unknown)=>unknown)=>fn({query})} as unknown as Database;
  const auth={identity:async()=>{checks++;if(options.revoke&&checks>1)throw new Error('REVOKED');return {id:'employee-1'};}} as unknown as AuthService;
  const model={config:()=>({enabled:true}),suggest:async()=>{modelCalls++;return options.output??suggestion;}} as unknown as IntakeAssistService;
  const controller=new WorkspaceController(db,auth,new IntakePolicyService(db),{} as VoiceAsrService,new IntakeInterpreterService(),model);
  controller.catalog=async()=>{catalogChecks++;return {items:options.changed&&catalogChecks>1?[]:catalog};};
  return {controller,writes,calls:()=>modelCalls};
}
test('controller stores only draft evidence and rechecks current identity/catalog after model response',async()=>{
  const valid=fixture();const result=await valid.controller.assistIntake({},input);
  assert.equal(result.candidate.serviceCode,'INC-PC');assert.equal(valid.writes.length,1);
  assert.match(String(valid.writes[0][0]),/INSERT INTO voice_drafts/);
  assert.equal(JSON.stringify(valid.writes).includes('INSERT INTO tickets'),false);
  const stored=JSON.parse((valid.writes[0][1] as string[])[1]);assert.ok(stored.assist.inputHash);assert.equal(stored.images,undefined);
  const revoked=fixture({revoke:true});await assert.rejects(()=>revoked.controller.assistIntake({},input),/REVOKED/);assert.equal(revoked.writes.length,0);
  const changed=fixture({changed:true});assert.equal((await changed.controller.assistIntake({},input)).candidate.serviceCode,null);
});
test('controller rejects sensitive source and generated content before draft persistence',async()=>{
  const source=fixture();await assert.rejects(()=>source.controller.assistIntake({},{...input,text:'password=private-source'}));assert.equal(source.calls(),0);
  const output=fixture({output:{...suggestion,description:'password=private-output'}});
  await assert.rejects(()=>output.controller.assistIntake({},input));
  assert.equal(output.writes.some(w=>String(w[0]).includes('INSERT INTO voice_drafts')),false);
});
test('clarification requires an owned unexpired matching parent and valid answers',async()=>{
  const valid=fixture({output:{...suggestion,questions:['SYSTEM']}});
  const first=await valid.controller.assistIntake({},input);
  const parent=JSON.parse((valid.writes[0][1] as string[])[1]);
  assert.equal(first.candidate.questions[0].id,'SYSTEM');
  const followup=fixture({parent});
  assert.equal((await followup.controller.assistIntake({},{...input,parentDraftId:id,answers:{SYSTEM:'电脑'}})).candidate.round,1);
  for(const body of [{...input,parentDraftId:id,answers:{}},{...input,text:'changed',parentDraftId:id,answers:{SYSTEM:'电脑'}},
    {...input,parentDraftId:id,answers:{ACCESS_HISTORY:'NEW'}}])await assert.rejects(()=>followup.controller.assistIntake({},body));
  const expired=fixture();await assert.rejects(()=>expired.controller.assistIntake({},{...input,parentDraftId:id,answers:{SYSTEM:'电脑'}}));
  assert.equal(expired.calls(),0);
});
test('feedback validates ownership, current catalog and accepted/changed semantics with idempotent writes',async()=>{
  const valid=fixture({candidate:{serviceCode:'INC-PC',interpreter:'multimodal'}});
  await valid.controller.matchFeedback({},{draftId:id,outcome:'ACCEPTED',selectedServiceCode:'INC-PC'});
  await valid.controller.matchFeedback({},{draftId:id,outcome:'CHANGED',selectedServiceCode:'REQ-ACCESS'});
  await valid.controller.matchFeedback({},{draftId:id,outcome:'NO_MATCH',selectedServiceCode:null});
  assert.equal(valid.writes.length,3);assert.match(String(valid.writes[0][0]),/ON CONFLICT\(draft_id\) DO UPDATE/);
  assert.equal(JSON.stringify(valid.writes).includes('employeeText'),false);
  for(const body of [{draftId:id,outcome:'ACCEPTED',selectedServiceCode:'REQ-ACCESS'},
    {draftId:id,outcome:'CHANGED',selectedServiceCode:'INC-PC'}, {draftId:id,outcome:'ACCEPTED',selectedServiceCode:'HIDDEN'},
    {draftId:id,outcome:'NO_MATCH',selectedServiceCode:'INC-PC'},{draftId:'bad',outcome:'NO_MATCH',selectedServiceCode:null}]){
    await assert.rejects(()=>valid.controller.matchFeedback({},body));
  }
  await assert.rejects(()=>fixture().controller.matchFeedback({},{draftId:id,outcome:'ACCEPTED',selectedServiceCode:'INC-PC'}));
});
test('disabled model never transmits data and reports capabilities without secrets',async()=>{
  const service=new IntakeAssistService();const previous=process.env.ENABLE_INTAKE_MULTIMODAL;
  process.env.ENABLE_INTAKE_MULTIMODAL='false';
  try{assert.equal(service.config().enabled,false);assert.equal(await service.suggest(input,context,catalog),undefined);assert.equal('token' in service.config(),false);}
  finally{if(previous===undefined)delete process.env.ENABLE_INTAKE_MULTIMODAL;else process.env.ENABLE_INTAKE_MULTIMODAL=previous;}
});
