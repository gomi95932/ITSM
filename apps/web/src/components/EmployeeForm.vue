<script setup lang="ts">
import { computed,nextTick,onBeforeUnmount,onMounted,ref,watch } from 'vue';
import { ArrowLeft,ArrowRight,Check,LoaderCircle,Mic,Paperclip,Search,Square,X,Sparkles,ThumbsUp,ThumbsDown } from 'lucide-vue-next';
import type { AccessAnswer,CatalogItem,CreateTicketInput,DelegationView,Impact,IntakeRecommendation,TicketReceipt,Urgency,PriorityEvidence,IntakeAssistConfig,IntakeAssistResult,IntakeMatchFeedback } from '@itsm/contracts';
import { api,ApiError,errorText } from '../api';
import { createRequestKey } from '../request-key';
import ContentBoundary from './ContentBoundary.vue';
import {categoryId,categoryName,systemId,systemName} from '../catalog-path';
import {attachmentAccept,attachmentMime,attachmentSize,uploadTicketAttachment} from '../ticket-attachments';
import {captureScreenToFile} from '../screen-capture';
import {imageLimit,useIntakeRecognition} from '../intake-recognition';
import {localOcr} from '../local-ocr';
import {intakeImage} from '../intake-image';

const props=defineProps<{ catalog:CatalogItem[]; initialCode?:string }>();
const emit=defineEmits<{ close:[]; created:[id:string] }>();
const serviceCode=ref(props.initialCode ?? ''),subject=ref(''),description=ref(''),fields=ref<Record<string,string>>({});
const impact=ref<Impact | ''>(''),urgency=ref<Urgency | ''>(''),error=ref(''),busy=ref(false),review=ref(false),draftId=ref<string>();
const service=computed(()=>props.catalog.find(item=>item.code===serviceCode.value));
const category=ref(service.value?categoryId(service.value):''),system=ref(service.value?systemId(service.value):'');
const categories=computed(()=>[...new Map(props.catalog.filter(i=>i.available).map(i=>[categoryId(i),{id:categoryId(i),name:categoryName(i)}])).values()]);
const systems=computed(()=>[...new Map(props.catalog.filter(i=>i.available&&categoryId(i)===category.value&&systemId(i)).map(i=>[systemId(i),{id:systemId(i),name:systemName(i)}])).values()]);
const selectable=computed(()=>props.catalog.filter(i=>i.available&&categoryId(i)===category.value&&(!system.value||systemId(i)===system.value)));
function changeCategory(){cancelMatch();system.value='';serviceCode.value='';draftNotice.value='';if(category.value)adoptTitle();}
function changeSystem(){serviceCode.value='';}
watch(serviceCode,()=>{if(service.value){category.value=categoryId(service.value);system.value=systemId(service.value);}});
const requestedValidityDays=ref<number | ''>('');
const isRequest=computed(()=>service.value?.type==='REQ');
const requestNeedsApproval=computed(()=>isRequest.value&&service.value?.maxValidityDays!=null);
const attachmentConfig=ref<{configured:boolean;maxBytes:number}>();
const attachments=ref<{id:string;file:File;state:'ready'|'uploaded'|'failed'|'blocked';message?:string}[]>([]);
const {readings,recognizing,recognizedText,matchText,imageCount}=useIntakeRecognition(attachments,description,category,localOcr);
const attachmentError=ref('');
const assistConfig=ref<IntakeAssistConfig>();
const assistResult=ref<IntakeAssistResult>();
const assistAnswers=ref<Record<string,string>>({}),assistSubject=ref(''),assistDescription=ref('');
const feedbackNotice=ref(''),feedbackBusy=ref(false),feedbackDraft=ref<{id:string;serviceCode:string|null}>();
let assistRequest:AbortController|undefined;
const assisting=ref(false);
const createdTicket=ref<TicketReceipt>();
const pendingAttachments=computed(()=>attachments.value.some(item=>item.state==='ready'||item.state==='failed'));
onMounted(async()=>{
  try {attachmentConfig.value=await api<typeof attachmentConfig.value>('/attachment-config');}
  catch {attachmentConfig.value={configured:false,maxBytes:0};}
});
const serviceHours=ref('');
onMounted(async()=>{try{serviceHours.value=(await api<{hours:string}>('/service-hours')).hours;}catch{serviceHours.value='';}});
onMounted(async()=>{try{assistConfig.value=await api<IntakeAssistConfig>('/intake/assist-config');}catch{assistConfig.value=undefined;}});
function addFiles(files:File[]) {
  const config=attachmentConfig.value;
  if(!config?.configured||busy.value||createdTicket.value)return;
  attachmentError.value='';
  const issues:string[]=[];
  for(const file of files) {
    if(attachments.value.length>=5){issues.push('每张工单创建时最多添加 5 个附件。');break;}
    if(!attachmentMime(file)||file.size<1||file.size>config.maxBytes){issues.push(`${file.name} 的格式或大小不符合要求。`);continue;}
    attachments.value.push({id:createRequestKey(),file,state:'ready'});
    contentSafe.value=false;
  }
  attachmentError.value=issues.join(' ');
}
function selectFiles(event:Event) {
  const input=event.currentTarget as HTMLInputElement;
  addFiles(Array.from(input.files??[]));
  input.value='';
}
async function captureScreen() {
  if(!attachmentConfig.value?.configured||busy.value||createdTicket.value)return;
  const file=await captureScreenToFile();
  if(!file){attachmentError.value='截屏失败或已被取消，也可以按 Cmd+Shift+4 截图后直接粘贴到描述框。';return;}
  addFiles([file]);
}
function pasteScreenshot(event:ClipboardEvent) {
  if(!attachmentConfig.value?.configured)return;
  const clipboard=event.clipboardData;
  const images=Array.from(clipboard?.items??[]).filter(item=>item.kind==='file'&&item.type.startsWith('image/'));
  if(!images.length)return;
  if(!clipboard?.getData('text/plain'))event.preventDefault();
  const files=images.flatMap((item,index)=>{
    const file=item.getAsFile();
    if(!file)return [];
    const extension=file.type==='image/png'?'png':file.type==='image/jpeg'?'jpg':null;
    return extension?[new File([file],`screenshot-${Date.now()}-${index+1}.${extension}`,{type:file.type})]:[file];
  });
  addFiles(files);
}
function exitForm() {
  if(createdTicket.value)emit('created',createdTicket.value.id);
  else emit('close');
}
const requestKey=ref(createRequestKey());
const requireIntakeDeclaration=false;
const contentSafe=ref(false),voiceSafe=ref(false),recordingSafe=ref(false);
const contentReady=computed(()=>!requireIntakeDeclaration||contentSafe.value);
const voiceReady=computed(()=>!requireIntakeDeclaration||voiceSafe.value);
const recordingReady=computed(()=>!requireIntakeDeclaration||recordingSafe.value);
const draftNotice=ref('');
const priorityEvidence=ref<PriorityEvidence>(),evidenceText=ref('');
function adoptPriorityEvidence(){
  if(!priorityEvidence.value||description.value!==evidenceText.value)return;
  if(priorityEvidence.value.impact)impact.value=priorityEvidence.value.impact;
  if(priorityEvidence.value.urgency)urgency.value=priorityEvidence.value.urgency;
}
const delegationId=ref(''),delegations=ref<DelegationView[]>([]);
onMounted(async()=>{try{const list=await api<{items:DelegationView[]}>('/delegations');delegations.value=list.items.filter(item=>item.active&&item.delegateId!==item.requesterId);const me=await api<{id:string}>('/auth/me');delegations.value=delegations.value.filter(item=>item.delegateId===me.id);}catch(e){error.value=errorText(e);}});
watch([serviceCode,subject,description,impact,urgency,fields,delegationId,requestedValidityDays],()=>{ requestKey.value=createRequestKey(); review.value=false; contentSafe.value=false; },{ deep:true });
watch(serviceCode,()=>{ fields.value={};requestedValidityDays.value=''; },{flush:'sync'});
const recommendation=ref<IntakeRecommendation>();
const accessOptions=[{value:'EXISTING',label:'以前可以，现在不行'},
  {value:'NEW',label:'首次申请开通'},{value:'UNSURE',label:'不确定'}] as const;
const matching=ref(false),compact=ref(false);
let matchRequest:AbortController|undefined;
let suggestedTitle='',generatedTitle='',imageDescription='';
function adoptTitle(){
  if(suggestedTitle&&(!subject.value.trim()||subject.value===generatedTitle)){
    generatedTitle=suggestedTitle;subject.value=suggestedTitle;
  }
}
const choices=computed(()=> (recommendation.value?.choices??[]).flatMap(choice=>{
  const item=props.catalog.find(i=>i.available&&i.code===choice.code&&i.formVersion===choice.formVersion);
  return item?[{item,fields:choice.fields}]:[];
}));
const fallback=computed(()=>props.catalog.find(i=>i.available&&i.type==='GEN'&&i.code===recommendation.value?.fallbackCode));
function servicePath(item:CatalogItem) {
  const names=item.navigation?.path.map(node=>node.name)??item.navigationPath??[];
  return [...names,...(item.navigation||names.at(-1)===item.name?[]:[item.name])].join(' / ')||item.name;
}
function cancelMatch(){matchRequest?.abort();matchRequest=undefined;matching.value=false;assistRequest?.abort();assistRequest=undefined;assisting.value=false;}
function resetMatch(){
  cancelMatch();recommendation.value=undefined;suggestedTitle='';draftNotice.value='';error.value='';
  assistResult.value=undefined;assistAnswers.value={};feedbackNotice.value='';feedbackDraft.value=undefined;
  if(!category.value)draftId.value=undefined;
}
watch([recognizedText,recognizing],()=>{if(!category.value)resetMatch();});
watch(()=>attachments.value.map(item=>item.id).join(','),()=>{if(!category.value)resetMatch();});
function skipRecognition(){
  for(const row of readings.value)if(row.state==='pending')row.state='skipped';
}
function chooseMatch(item:CatalogItem,values:Record<string,string>={}) {
  if(!description.value.trim()&&recognizedText.value){
    imageDescription=recognizedText.value;description.value=imageDescription;
  }
  serviceCode.value=item.code;fields.value={...values};compact.value=true;adoptTitle();
  draftNotice.value='';error.value='';
}
function startOver(){
  if(imageDescription&&description.value===imageDescription&&imageDescription===recognizedText.value){
    description.value='';
    if(subject.value===generatedTitle)subject.value='';
  }
  imageDescription='';
  resetMatch();compact.value=false;category.value='';changeCategory();draftId.value=undefined;
  priorityEvidence.value=undefined;
}
async function matchService(answer?:AccessAnswer){
  const text=matchText.value;
  if(matching.value||assisting.value||recognizing.value||!contentReady.value||!text||text.length>4000||category.value)return;
  const controller=new AbortController();matchRequest=controller;matching.value=true;error.value='';
  const timer=setTimeout(()=>controller.abort(),8000);
  try {
    const result=await api<{id:string;candidate:{subject:string;serviceCode:string|null;recommendation:IntakeRecommendation}}>(
      '/intake/interpret',{method:'POST',body:{text,contentClass:'GENERAL',answer},signal:controller.signal});
    if(controller!==matchRequest||disposed||category.value||matchText.value!==text)return;
    const candidate=result.candidate;
    recommendation.value=candidate.recommendation;draftId.value=result.id;
    feedbackDraft.value={id:result.id,serviceCode:candidate.serviceCode};feedbackNotice.value='';
    suggestedTitle=recognizedText.value&&description.value.trim()?Array.from(description.value.trim().replace(/\s+/g,' ')).slice(0,80).join(''):candidate.subject;
    const first=choices.value[0];
    if(first&&candidate.serviceCode===first.item.code)chooseMatch(first.item,first.fields);
  }catch(e){
    if(controller===matchRequest)error.value=e instanceof ApiError?errorText(e):'服务匹配暂不可用，可手动选择目录。';
  }finally{clearTimeout(timer);if(controller===matchRequest){matching.value=false;matchRequest=undefined;}}
}
async function assistService(followup=false){
  if(!assistConfig.value?.enabled||assisting.value||matching.value||recognizing.value||category.value||description.value.length>4000)return;
  const parent=followup?assistResult.value:undefined;
  if(parent&&parent.candidate.questions.some(q=>!assistAnswers.value[q.id]?.trim()))return;
  const text=description.value,ocrText=recognizedText.value,answers={...assistAnswers.value};
  if(!followup){assistResult.value=undefined;assistAnswers.value={};feedbackDraft.value=undefined;feedbackNotice.value='';}
  const controller=new AbortController();cancelMatch();assistRequest=controller;assisting.value=true;error.value='';
  const timer=setTimeout(()=>controller.abort(),45000);
  try{
    const images=[];
    for(const row of readings.value.slice(0,2))images.push(await intakeImage(row.file,controller.signal));
    const result=await api<IntakeAssistResult>('/intake/assist',{method:'POST',signal:controller.signal,body:{
      text,ocrText,images,consent:true,contentClass:'GENERAL',
      ...(parent?{parentDraftId:parent.id,answers}:{})}});
    if(controller!==assistRequest||disposed||category.value||description.value!==text||recognizedText.value!==ocrText)return;
    assistResult.value=result;assistAnswers.value={};
    assistSubject.value=result.candidate.subject;assistDescription.value=result.candidate.description;
    feedbackDraft.value={id:result.id,serviceCode:result.candidate.serviceCode};feedbackNotice.value='';
    if(result.candidate.fallbackReason==='INTAKE_UNAVAILABLE')error.value='智能整理暂不可用，已保留文字匹配建议，也可手动选择服务。';
  }catch(e){if(controller===assistRequest)error.value=e instanceof ApiError?errorText(e):'智能整理未完成，原始内容已保留，可继续匹配服务或手动选择。';}
  finally{clearTimeout(timer);if(controller===assistRequest){assistRequest=undefined;assisting.value=false;}}
}
async function adoptAssist(){
  const result=assistResult.value;if(assisting.value||!result||result.candidate.questions.length)return;
  cancelMatch();
  // Editing the description invalidates recognition state. Install the accepted draft afterwards.
  description.value=assistDescription.value.trim();subject.value=assistSubject.value.trim();
  await nextTick();
  generatedTitle=subject.value;suggestedTitle=subject.value;
  recommendation.value=result.candidate.recommendation;draftId.value=result.id;
  feedbackDraft.value={id:result.id,serviceCode:result.candidate.serviceCode};
  const item=props.catalog.find(i=>i.available&&i.code===result.candidate.serviceCode);
  if(item)chooseMatch(item);
  assistResult.value=undefined;
}
async function sendMatchFeedback(outcome:IntakeMatchFeedback){
  const draft=feedbackDraft.value;if(!draft||feedbackBusy.value)return;
  feedbackBusy.value=true;feedbackNotice.value='';
  try{await api('/intake/feedback',{method:'POST',body:{draftId:draft.id,outcome,selectedServiceCode:outcome==='NO_MATCH'?null:serviceCode.value}});
    feedbackNotice.value='已记录匹配反馈';}
  catch(e){feedbackNotice.value=errorText(e);}
  finally{feedbackBusy.value=false;}
}
const voiceOpen=ref(false),transcript=ref(''),recording=ref(false),voiceBusy=ref(false),consent=ref(false),canRecord=ref(false),voiceError=ref(''),recordedSeconds=ref(0);
const requestingMic=ref(false),voiceTranscribing=ref(false);
watch(transcript,()=>{voiceSafe.value=false;});
let recorder:MediaRecorder | undefined,stream:MediaStream | undefined,timeout:ReturnType<typeof setTimeout> | undefined;
let clock:ReturnType<typeof setInterval>|undefined,voiceRequest:AbortController|undefined,recordingGeneration=0;
let disposed=false;
function cleanup() { if(timeout) clearTimeout(timeout);if(clock)clearInterval(clock);timeout=undefined;clock=undefined;stream?.getTracks().forEach(track=>track.stop());recording.value=false; }
function cancelRecording() {recordingGeneration++;voiceRequest?.abort();if(recorder?.state==='recording')recorder.stop();cleanup();voiceBusy.value=false;requestingMic.value=false;voiceTranscribing.value=false;}
onBeforeUnmount(()=>{ disposed=true;cancelRecording();cancelMatch(); });
async function openVoice() {
  cancelMatch();
  voiceOpen.value=true;voiceError.value='';
  try { const config=await api<{ recordingEnabled:boolean }>('/voice/config');
    const mobileDingTalk=/DingTalk/i.test(navigator.userAgent)&&(/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)||(/Macintosh/i.test(navigator.userAgent)&&navigator.maxTouchPoints>1));
    canRecord.value=config.recordingEnabled && mobileDingTalk && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder!=='undefined'; }
  catch(e) {voiceError.value=errorText(e);}
}
async function record() {
  if(recording.value) {recorder?.stop();return;}
  if(!consent.value||!recordingReady.value||voiceBusy.value||requestingMic.value)return;
  const generation=++recordingGeneration;
  voiceError.value='';
  requestingMic.value=true;
  try {
    const acquired=await navigator.mediaDevices.getUserMedia({audio:true});
    if(disposed||generation!==recordingGeneration) {acquired.getTracks().forEach(track=>track.stop());return;}
    stream=acquired;
    requestingMic.value=false;
    const mime=['audio/webm','audio/mp4','audio/ogg'].find(value=>MediaRecorder.isTypeSupported(value));
    if(!mime) {cleanup();voiceError.value='当前客户端不支持录音格式，请使用文字。';return;}
    recorder=new MediaRecorder(stream,{mimeType:mime,audioBitsPerSecond:48000});
    const chunks:BlobPart[]=[];let bytes=0,tooLarge=false;
    recorder.ondataavailable=event=>{if(generation!==recordingGeneration)return;bytes+=event.data.size;
      if(bytes>2000000){tooLarge=true;if(recorder?.state==='recording')recorder.stop();}else chunks.push(event.data);};
    recorder.onerror=()=>{if(generation!==recordingGeneration)return;cancelRecording();voiceError.value='录音中断，请使用文字。';};
    recorder.onstop=async()=>{
      if(disposed||generation!==recordingGeneration)return;cleanup();
      if(tooLarge){voiceError.value='录音过大，请缩短录音或使用文字。';return;}
      voiceBusy.value=true;voiceTranscribing.value=true;voiceRequest=new AbortController();
      try {
        const blob=new Blob(chunks,{type:mime});if(blob.size>2000000)throw new Error('Audio size');
        const audio=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=reject;reader.readAsDataURL(blob);});
        if(disposed||generation!==recordingGeneration)return;
        const result=await api<{text:string}>('/voice/transcribe',{method:'POST',body:{audio,mimeType:mime,consent:true,contentClass:'GENERAL'},signal:voiceRequest.signal});
        if(disposed||generation!==recordingGeneration)return;
        transcript.value=result.text;
      }catch(e){if(!disposed&&generation===recordingGeneration)voiceError.value=errorText(e);}finally{if(generation===recordingGeneration){voiceBusy.value=false;voiceTranscribing.value=false;}}
    };
    recorder.start(500);recording.value=true;recordedSeconds.value=0;
    const started=Date.now();clock=setInterval(()=>{recordedSeconds.value=Math.min(30,Math.floor((Date.now()-started)/1000));},250);
    timeout=setTimeout(()=>recorder?.state==='recording' && recorder.stop(),29500);
  }catch{if(!disposed&&generation===recordingGeneration){requestingMic.value=false;cleanup();voiceError.value='未获得麦克风权限，请继续使用文字。';}}
}
async function interpret() {
  if(!voiceReady.value){voiceError.value='请先确认内容安全声明。';return;}
  voiceBusy.value=true;voiceError.value='';
  try {
    const result=await api<{id:string;candidate:{serviceCode:string|null;subject:string;description:string;fields:Record<string,string>;fallbackReason?:string;priorityEvidence?:PriorityEvidence}}>('/voice/interpret',{method:'POST',body:{text:transcript.value,contentClass:'GENERAL'}});
    const candidate=result.candidate;
    recommendation.value=undefined;suggestedTitle='';compact.value=false;error.value='';
    if(candidate.serviceCode && props.catalog.some(item=>item.code===candidate.serviceCode && item.available))serviceCode.value=candidate.serviceCode;
    else serviceCode.value='';
    await nextTick();
    subject.value=candidate.subject;description.value=candidate.description;fields.value=candidate.fields;draftId.value=result.id;
    priorityEvidence.value=candidate.priorityEvidence;evidenceText.value=candidate.description;
    draftNotice.value=candidate.fallbackReason==='INTAKE_LOW_CONFIDENCE'?'暂时无法确定服务，请选择服务并核对信息。':candidate.fallbackReason?'已保留问题描述，请核对服务和必填信息。':'';
    voiceOpen.value=false;
  }catch(e){voiceError.value=errorText(e);}finally{voiceBusy.value=false;}
}
function check() {
  error.value='';
  if(!contentReady.value){error.value='请先确认内容安全声明。';return;}
  if(!service.value?.available || !subject.value.trim() || !description.value.trim() || !impact.value || !urgency.value || service.value.fields.some(field=>field.required&&!fields.value[field.key]?.trim())) {
    error.value='请补全必填信息。';return;
  }
  if(requestNeedsApproval.value&&(!Number.isInteger(requestedValidityDays.value)||Number(requestedValidityDays.value)<1
    ||Number(requestedValidityDays.value)>(service.value.maxValidityDays??0))){error.value='请填写服务允许范围内的申请有效天数。';return;}
  review.value=true;
}
async function submit() {
  if(!review.value || !contentReady.value || busy.value || !service.value || !impact.value || !urgency.value)return;
  busy.value=true;error.value='';
  const allowed=Object.fromEntries(Object.entries(fields.value).filter(([key])=>service.value!.fields.some(field=>field.key===key)));
  const body:CreateTicketInput={contentClass:'GENERAL',serviceCode:serviceCode.value,formVersion:service.value.formVersion,subject:subject.value,description:description.value,impact:impact.value,urgency:urgency.value,fields:allowed,...(requestNeedsApproval.value?{requestedValidityDays:Number(requestedValidityDays.value)}:{}),...(draftId.value?{draftId:draftId.value}:{}),...(delegationId.value?{delegationId:delegationId.value}:{})};
  try{
    const result=createdTicket.value??await api<TicketReceipt>('/tickets',{method:'POST',body,key:requestKey.value});
    createdTicket.value=result;
    for(const item of attachments.value) {
      if(disposed)return;
      if(item.state==='uploaded'||item.state==='blocked')continue;
      try {
        const state=await uploadTicketAttachment(result.id,item.file,'PUBLIC',attachmentConfig.value?.maxBytes??0);
        item.state=state==='CLEAN'?'uploaded':'blocked';
        item.message=state==='CLEAN'?'已上传':'未通过安全扫描';
      } catch(e) {
        item.state='failed';item.message=errorText(e);
      }
    }
    if(!disposed&&attachments.value.every(item=>item.state==='uploaded'))emit('created',result.id);
  }
  catch(e){
    if(e instanceof ApiError&&e.code==='DRAFT_EXPIRED'){
      draftId.value=undefined;requestKey.value=createRequestKey();review.value=false;priorityEvidence.value=undefined;
      error.value='草稿已过期，填写内容已保留。请重新核对后提交。';
    }else error.value=errorText(e);
  }finally{busy.value=false;}
}
</script>

<template>
  <section class="request-page">
    <button v-if="!createdTicket" class="text-button" :disabled="busy" @click="exitForm"><ArrowLeft :size="17"/> 返回</button>
    <div class="page-title"><div><p class="eyebrow">IT 服务台</p><h1>{{isRequest?'提交服务申请':'提交报障'}}</h1></div><button v-if="!review" class="icon-button" title="语音输入" aria-label="语音输入" :disabled="busy" @click="openVoice"><Mic :size="20"/></button></div>
    <p v-if="review&&delegationId" class="muted">申请人：{{delegations.find(item=>item.id===delegationId)?.requesterName}}（授权代报）</p>
    <p v-if="draftNotice&&!review" role="status" class="muted">{{draftNotice}}</p>
    <p class="muted">IT 服务时间（北京时间）：{{serviceHours||'以服务日历为准'}}。节假日及调休以服务日历为准。非工作时间可正常提单，从下一个服务时段开始计时。</p>
    <form v-if="!review" class="request-form" @submit.prevent="check">
      <div>
        <label>{{!category?'您遇到了什么 IT 问题？':isRequest?'申请说明':'详细情况'}} <span v-if="category||!attachmentConfig?.configured" class="required">*</span><textarea v-model="description" :required="!!category" maxlength="10000" rows="5" :aria-describedby="attachmentConfig?.configured?'form-attachment-hint':undefined" :placeholder="isRequest?'说明申请用途及所需范围':!category&&attachmentConfig?.configured?'例如：电脑开机后一直蓝屏，也可直接粘贴报错截图':'例如：今天早上电脑开机后一直蓝屏'" @input="resetMatch" @paste="pasteScreenshot"/></label>
        <div v-if="attachmentConfig?.configured" class="draft-attachments">
          <div class="attachment-tools">
            <label class="file-picker"><Paperclip :size="16"/> 添加附件<input type="file" multiple :accept="attachmentAccept" @change="selectFiles"/></label>
            <button type="button" class="secondary" :disabled="busy" @click="captureScreen"><Square :size="16"/> 一键截屏</button>
          </div>
          <p id="form-attachment-hint" class="caption">最多 5 个附件，每个不超过 {{attachmentSize(attachmentConfig.maxBytes)}}，支持粘贴 PNG/JPG 截图。</p>
          <p v-if="attachmentError" class="error-banner" role="alert">{{attachmentError}}</p>
          <ul v-if="attachments.length"><li v-for="(item,index) in attachments" :key="item.id"><span>{{item.file.name}} · {{attachmentSize(item.file.size)}}</span><button type="button" class="icon-button" :title="'移除 '+item.file.name" :aria-label="'移除 '+item.file.name" @click="attachments.splice(index,1)"><X :size="16"/></button></li></ul>
          <div v-if="!category&&readings.length" class="image-evidence">
            <p v-if="imageCount>imageLimit" class="caption">仅识别前 {{imageLimit}} 张图片，其余图片保留为附件。</p>
            <div v-if="recognizing" class="match-options"><LoaderCircle class="spin" :size="16"/><span role="status">正在本机识别截图…</span><button type="button" class="text-button" @click="skipRecognition">跳过识别</button></div>
            <template v-for="row in readings" :key="row.id">
              <label v-if="row.state==='ready'">截图文字 · {{row.file.name}}<textarea v-model="row.text" rows="2" maxlength="1000" placeholder="已排除此截图的文字"/></label>
              <div v-else-if="row.state!=='pending'" class="match-options">
                <span role="status">{{row.file.name}}：{{row.state==='failed'?'识别失败':row.state==='skipped'?'已跳过识别':'未识别出清晰文字'}}。附件已保留，可输入描述或手动选择目录。</span>
                <button type="button" class="text-button" :disabled="matching" @click="resetMatch();row.state='pending'">重新识别</button>
              </div>
            </template>
            <p v-if="recognizedText" class="caption">“匹配服务”仅发送文字。建单后会上传原图，如有敏感信息请移除图片并先打码。</p>
          </div>
        </div>
        <p v-else-if="attachmentConfig" class="caption">当前环境尚未开放附件上传。</p>
      </div>
      <template v-if="!category">
        <ContentBoundary v-model="contentSafe" :show-declaration="requireIntakeDeclaration"/>
        <template v-if="assistConfig?.enabled">
          <button type="button" class="secondary" :disabled="assisting||matching||recognizing||description.length>4000||(!matchText&&!readings.length)" @click="assistService()"><LoaderCircle v-if="assisting" class="spin" :size="16"/><Sparkles v-else :size="16"/>{{assisting?'正在整理':'图文智能整理'}}</button>
          <p class="caption">点击后将描述及前两张图片的压缩副本发送至公司配置的图片理解服务，请先移除敏感内容或打码。</p>
        </template>
        <section v-if="assistResult" class="assist-draft" aria-label="智能整理草稿">
          <template v-if="assistResult.candidate.questions.length">
            <label v-for="question in assistResult.candidate.questions" :key="question.id">{{question.label}}
              <select v-if="question.options" v-model="assistAnswers[question.id]"><option value="" disabled>请选择</option><option v-for="option in question.options" :key="option.value" :value="option.value">{{option.label}}</option></select>
              <input v-else v-model="assistAnswers[question.id]" maxlength="300"/>
            </label>
            <button type="button" class="secondary" :disabled="assisting||assistResult.candidate.questions.some(q=>!assistAnswers[q.id]?.trim())" @click="assistService(true)"><ArrowRight :size="16"/>补充并继续</button>
          </template>
          <template v-else>
            <label>建议标题<input v-model="assistSubject" maxlength="80"/></label>
            <label>建议描述<textarea v-model="assistDescription" rows="5" maxlength="4000"/></label>
            <p v-if="assistResult.candidate.serviceCode" role="status">建议服务 · {{props.catalog.find(i=>i.code===assistResult?.candidate.serviceCode)?.name}}</p>
            <button type="button" class="secondary" :disabled="assisting||!assistSubject.trim()||!assistDescription.trim()" @click="adoptAssist"><Check :size="16"/>采用并核对草稿</button>
          </template>
        </section>
        <p v-if="matchText.length>4000" role="status">匹配文字超过 4000 字，请精简文字或手动选择服务，原文将保留。</p>
        <div v-else-if="recommendation?.intent==='ACCESS'" class="match-options">
          <strong>以前可以正常访问吗？</strong>
          <button v-for="option in accessOptions" :key="option.value" type="button" class="secondary" :disabled="matching||!contentReady" @click="matchService(option.value)">{{option.label}}</button>
        </div>
        <div v-else-if="recommendation" class="match-options">
          <strong role="status">{{choices.length?'您指的是哪项服务？':recommendation.intent==='REQ'?'没有匹配到可办理的申请，请联系服务台确认申请渠道。':'暂时无法确定服务，请补充问题描述或手动选择。'}}</strong>
          <button v-for="choice in choices" :key="choice.item.code" type="button" class="secondary" @click="chooseMatch(choice.item,choice.fields)">{{servicePath(choice.item)}}</button>
          <button v-if="fallback" type="button" class="secondary" @click="chooseMatch(fallback)">请服务台协助分类 · {{fallback.name}}</button>
        </div>
        <button v-else type="button" class="primary" :disabled="!matchText||matchText.length>4000||recognizing||matching||assisting||!contentReady" @click="matchService()"><LoaderCircle v-if="matching" class="spin" :size="16"/><Search v-else :size="16"/>{{matching?'正在匹配':'匹配服务'}}</button>
      </template>
      <div v-if="compact&&service" class="match-result" role="status">
        <strong>{{servicePath(service)}}</strong>
        <button type="button" class="text-button" @click="compact=false">更换服务</button>
      </div>
      <div v-if="feedbackDraft" class="match-options">
        <button v-if="serviceCode" type="button" class="text-button" :disabled="feedbackBusy||busy" @click="sendMatchFeedback(serviceCode===feedbackDraft.serviceCode?'ACCEPTED':'CHANGED')"><ThumbsUp :size="16"/>{{serviceCode===feedbackDraft.serviceCode?'匹配准确':'已改选服务'}}</button>
        <button type="button" class="text-button" :disabled="feedbackBusy||busy" @click="sendMatchFeedback('NO_MATCH')"><ThumbsDown :size="16"/>未匹配到合适服务</button>
        <span v-if="feedbackNotice" role="status">{{feedbackNotice}}</span>
      </div>
      <label v-if="!compact||!service" class="category-picker">{{category?'一级目录':'或手动选择一级目录'}}<select v-model="category" :required="!!category" aria-label="一级目录" @change="changeCategory"><option value="" disabled>请选择</option><option v-for="item in categories" :key="item.id" :value="item.id">{{item.name}}</option></select></label>
      <template v-if="category">
      <button v-if="!compact" type="button" class="text-button rematch" @click="startOver"><Search :size="15"/>重新匹配服务</button>
      <label v-if="!compact&&systems.length">二级分类<select v-model="system" aria-label="二级分类" @change="changeSystem"><option value="">全部</option><option v-for="item in systems" :key="item.id" :value="item.id">{{item.name}}</option></select></label>
      <label v-if="!compact">服务类型 <span class="required">*</span><select v-model="serviceCode" required aria-label="服务类型"><option value="" disabled>请选择</option><option v-for="item in selectable" :key="item.code" :value="item.code">{{ item.navigation?.path.at(-1)?.name??item.name }}</option></select></label>
      <label v-if="delegations.length">申请人<select v-model="delegationId" aria-label="申请人"><option value="">本人</option><option v-for="item in delegations" :key="item.id" :value="item.id">{{item.requesterName}}（已授权代报）</option></select></label>
      <label>{{isRequest?'申请标题':'问题标题'}} <span class="required">*</span><input v-model="subject" required maxlength="200" :placeholder="isRequest?'例如：申请 WMS 出库查询权限':'例如：WMS 登录后无法打开出库页面'"/></label>
      <div class="form-grid"><label>影响范围 <span class="required">*</span><select v-model="impact" required aria-label="影响范围"><option value="" disabled>请选择</option><option value="INDIVIDUAL">仅我一人</option><option value="DEPARTMENT">部门 / 多人</option><option value="COMPANY">全公司 / 核心生产</option></select></label><label>紧急程度 <span class="required">*</span><select v-model="urgency" required aria-label="紧急程度"><option value="" disabled>请选择</option><option value="LOW">可正常工作，部分受影响</option><option value="MEDIUM">工作明显受影响</option><option value="HIGH">工作中断，暂无替代方式</option></select></label></div>
      <div v-if="priorityEvidence&&description===evidenceText" class="detail-section"><strong>分级待核对</strong><p v-if="priorityEvidence.impactQuote">{{priorityEvidence.impact==='COMPANY'?'全公司 / 核心生产':priorityEvidence.impact==='DEPARTMENT'?'部门 / 多人':'单人'}} · 依据：{{priorityEvidence.impactQuote}}</p><p v-if="priorityEvidence.urgencyQuote">{{priorityEvidence.urgency==='HIGH'?'工作中断':priorityEvidence.urgency==='MEDIUM'?'明显影响':'可计划'}} · 依据：{{priorityEvidence.urgencyQuote}}</p><p v-if="!priorityEvidence.impact||!priorityEvidence.urgency" class="muted">影响范围或中断情况仍需补充。</p><button type="button" class="secondary" :disabled="!priorityEvidence.impact&&!priorityEvidence.urgency" @click="adoptPriorityEvidence"><Check :size="16"/>确认采用建议</button></div>
      <label v-for="field in service?.fields ?? []" :key="field.key">{{field.label}} <span v-if="field.required" class="required">*</span><select v-if="field.options" v-model="fields[field.key]" :required="field.required" :aria-label="field.label"><option value="">请选择</option><option v-for="option in field.options" :key="option">{{option}}</option></select><input v-else v-model="fields[field.key]" :required="field.required" :aria-label="field.label" maxlength="500"/></label>
      <label v-if="requestNeedsApproval">申请有效天数 <span class="required">*</span><input v-model.number="requestedValidityDays" type="number" min="1" :max="service?.maxValidityDays??1" step="1" required aria-label="申请有效天数"/></label>
      </template>
      <p v-if="error" role="alert" class="error-banner">{{error}}</p>
      <ContentBoundary v-if="category" v-model="contentSafe" :show-declaration="requireIntakeDeclaration"/>
      <div v-if="category" class="form-footer"><button type="button" class="secondary" @click="emit('close')">取消</button><button class="primary" type="submit">核对信息 <ArrowRight :size="17"/></button></div>
    </form>
    <div v-else class="review-page">
      <h2>{{createdTicket?'工单已提交':isRequest?'确认申请信息':'确认报障信息'}}</h2>
      <dl class="fact-list"><dt>服务</dt><dd>{{service&&servicePath(service)}}</dd><dt>标题</dt><dd>{{subject}}</dd>
        <dt>{{isRequest?'申请说明':'详细情况'}}</dt><dd class="multiline">{{description}}</dd>
        <dt>影响范围</dt><dd>{{({INDIVIDUAL:'仅我一人',DEPARTMENT:'部门 / 多人',COMPANY:'全公司 / 核心生产'})[impact || 'INDIVIDUAL']}}</dd>
        <dt>紧急程度</dt><dd>{{({LOW:'可正常工作，部分受影响',MEDIUM:'工作明显受影响',HIGH:'工作中断，暂无替代方式'})[urgency || 'LOW']}}</dd>
        <template v-for="field in service?.fields ?? []" :key="field.key"><dt>{{field.label}}</dt><dd>{{fields[field.key] || '未填写'}}</dd></template>
        <template v-if="requestNeedsApproval"><dt>申请有效天数</dt><dd>{{requestedValidityDays}} 天</dd></template>
      </dl>
      <ul v-if="attachments.length" class="draft-attachments" aria-label="待提交附件">
        <li v-for="item in attachments" :key="item.id"><span>{{item.file.name}}</span><span :class="{'danger-text':item.state==='failed'||item.state==='blocked'}">{{item.message??'待上传'}}</span></li>
      </ul>
      <p v-if="createdTicket" role="status">{{createdTicket.number}}{{busy?' · 正在上传附件':''}}</p>
      <p v-else class="muted">{{requestNeedsApproval?'提交后进入审批，审批通过后安排交付。':'提交后由服务台受理。'}}</p>
      <p v-if="error" role="alert" class="error-banner">{{error}}</p>
      <div class="form-footer"><button class="secondary" :disabled="busy" @click="createdTicket?exitForm():review=false">{{createdTicket?'查看已提交工单':'返回修改'}}</button><button v-if="!createdTicket||pendingAttachments" class="primary" :disabled="busy" @click="submit"><LoaderCircle v-if="busy" :size="17" class="spin"/><Check v-else :size="17"/> {{createdTicket?(busy?'正在上传附件':'重试未上传附件'):'确认提交'}}</button></div>
    </div>
    <div v-if="voiceOpen" class="modal-backdrop" @click.self="!recording&&!voiceBusy&&!requestingMic&&(voiceOpen=false)">
      <section role="dialog" aria-modal="true" aria-labelledby="voice-title" class="modal">
        <header class="section-heading"><h2 id="voice-title">一句话描述问题</h2><button class="icon-button" aria-label="关闭语音输入" title="关闭" :disabled="recording||voiceBusy||requestingMic" @click="voiceOpen=false"><X :size="20"/></button></header>
        <p v-if="!canRecord" class="muted">录音暂未开放，可先输入问题描述。</p>
        <template v-else>
          <label class="checkbox-label"><input v-model="consent" type="checkbox" :disabled="recording||voiceBusy||requestingMic"/> 同意将本次录音发送至公司批准的内部转写服务</label>
          <ContentBoundary v-if="requireIntakeDeclaration&&!recording&&!voiceBusy&&!requestingMic" v-model="recordingSafe"/>
          <button class="record-button" :class="{recording}" :disabled="(!recording&&(!consent||!recordingReady))||voiceBusy||requestingMic" @click="record"><Square v-if="recording" :size="24"/><Mic v-else :size="24"/>{{recording?'停止录音':'开始录音'}}</button>
          <p v-if="recording" role="status">已录音 {{recordedSeconds}} 秒 / 30 秒</p>
          <p v-else-if="voiceTranscribing" role="status">正在转写…</p>
          <p v-else-if="requestingMic" role="status">正在等待麦克风授权…</p>
          <button v-if="recording||voiceTranscribing||requestingMic" class="secondary" type="button" @click="cancelRecording">取消本次录音</button>
        </template>
        <label>问题描述<textarea v-model="transcript" rows="5" maxlength="4000" :disabled="recording||voiceBusy||requestingMic"/></label>
        <ContentBoundary v-model="voiceSafe" :show-declaration="requireIntakeDeclaration"/>
        <p v-if="voiceError" class="error-banner" role="alert">{{voiceError}}</p>
        <button class="primary full" :disabled="!voiceReady||!transcript.trim()||recording||voiceBusy||requestingMic" @click="interpret"><LoaderCircle v-if="voiceBusy" :size="17" class="spin"/> 整理为草稿</button>
      </section>
    </div>
  </section>
</template>
<style scoped>
.match-options,.match-result{display:flex;align-items:center;flex-wrap:wrap;gap:10px;overflow-wrap:anywhere}
.match-options strong{width:100%;font-size:14px}
.match-options button{white-space:normal;text-align:left;max-width:100%}
.match-result{margin:20px 0;padding:12px 0;border-block:1px solid #dfe5e8;color:#0c6d5a;justify-content:space-between;font-size:14px}
.category-picker{margin-top:24px;padding-top:20px;border-top:1px solid #dfe5e8}
.rematch{margin:-12px 0 12px}
.draft-attachments{margin-top:10px}
.image-evidence{display:grid;grid-template-columns:minmax(0,1fr);gap:8px;overflow-wrap:anywhere;font-size:14px;padding-block:8px}
.assist-draft{display:grid;gap:12px;padding-block:16px;border-block:1px solid #dfe5e8;min-width:0}
.assist-draft input,.assist-draft textarea,.assist-draft select{max-width:100%;min-width:0}
.image-evidence .match-options span{min-width:0;flex:1 1 160px}
.attachment-tools,.file-picker{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.file-picker{position:relative;cursor:pointer;border:1px solid #cbd3d8;border-radius:6px;background:#fff;padding:0 12px;min-height:38px;font-size:13px}
.file-picker:hover{background:#f2f6f5}
.file-picker:focus-within{outline:2px solid #117965;outline-offset:2px}
.file-picker input{position:absolute;inset:0;opacity:0;width:100%;height:100%;min-height:0;cursor:pointer}
.draft-attachments .caption{margin-top:6px}
.draft-attachments ul,ul.draft-attachments{list-style:none;padding:0}
.draft-attachments li{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:5px 0}
.draft-attachments li span{min-width:0;overflow-wrap:anywhere}
</style>
