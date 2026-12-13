import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CatalogItem } from '@itsm/contracts';
import { recommendServices,voiceCandidate } from './voice-catalog.js';
const service=(code:string,name:string,options:string[]):CatalogItem=>({code,name,description:'',type:'INC',available:true,formVersion:7,
  fields:[{key:'application',label:'系统',required:true,options},{key:'location',label:'地点',required:true}]});
const examples=[service('pc','电脑与外设',[]),service('erp','ERP系统问题',[]),service('generic','业务系统故障',['ERP','WMS']),
  service('network','网络与 VPN',[]),service('mail','邮箱与协作',[]),service('share','共享目录异常',[]),
  {...service('vpn-request','VPN 开通',[]),type:'REQ' as const},
  {...service('share-request','共享目录权限',[]),type:'REQ' as const},
  {...service('GEN-OTHER','其他 IT 事项',[]),type:'GEN' as const}];
test('natural descriptions resolve to the available object rather than a generic system',()=>{
  for(const [text,expected] of [['我的笔记本一直蓝屏','pc'],['办公室 Wi-Fi 断了','network'],['Outlook收不到邮件','mail'],
    ['ＥＲＰ采购单报错','erp'],['WMS 登录报错','generic'],['VPN 连不上','network'],['帮我开通 VPN','vpn-request'],
    ['共享盘以前能用，现在提示无权限','share']])assert.equal(voiceCandidate(text,examples).serviceCode,expected,text);
  assert.equal(voiceCandidate('XPDMX 断开',[service('pdm','PDM系统问题',[])]).serviceCode,null);
  assert.equal(voiceCandidate('需要申请VPN',examples.filter(i=>i.type!=='REQ')).recommendation.fallbackCode,null);
  assert.equal(voiceCandidate('需要申请VPN',examples.filter(i=>i.type!=='REQ')).serviceCode,null);
});
test('access clarification never silently creates a request or offers an unavailable fallback',()=>{
  const text='共享文件夹没有权限';
  assert.equal(recommendServices(text,examples).intent,'ACCESS');
  assert.equal(recommendServices('共享盘以前没有权限',examples).intent,'REQ');
  assert.equal(recommendServices('OA申请流程报错',examples).intent,'INC');
  assert.deepEqual(recommendServices(text,examples).choices,[]);
  assert.equal(voiceCandidate(text,examples,'EXISTING').serviceCode,'share');
  assert.equal(voiceCandidate(text,examples,'NEW').serviceCode,'share-request');
  assert.equal(recommendServices(text,examples,'UNSURE').fallbackCode,'GEN-OTHER');
  assert.equal(recommendServices('需要帮助',examples.filter(i=>i.type!=='GEN')).fallbackCode,null);
});
test('an incidental description match offers a choice without prefilling',()=>{
  const draft=voiceCandidate('邮箱打不开',[{...service('general','业务系统问题',[]),description:'可以咨询邮箱问题'}]);
  assert.equal(draft.serviceCode,null);
  assert.equal(draft.recommendation.choices[0].code,'general');
});
test('ambiguous choices are bounded and hide unpublished or inaccessible entries',()=>{
  const catalog=['a','b','c','d','e','f'].map(code=>({...service(code,'OA系统问题',[]),published:code!=='a',available:code!=='b'}));
  const draft=voiceCandidate('OA流程提交报错',catalog);
  assert.equal(draft.serviceCode,null);
  assert.deepEqual(draft.recommendation.choices.map(i=>i.code),['c','d','e']);
});
test('voice suggests configurable service codes and field keys without a fixed system list',()=>{
  const candidate=voiceCandidate('PDM 无法登录',[service('CUSTOM-PDM','研发系统',['PDM','PLM'])]);
  assert.equal(candidate.serviceCode,'CUSTOM-PDM');assert.deepEqual(candidate.fields,{application:'PDM'});
  assert.deepEqual(candidate.missingFields,['impact','urgency','location']);assert.equal(candidate.requiresReview,true);
});
test('ambiguous, unavailable and unknown services stay unselected',()=>{
  const a=service('CUSTOM-A','研发系统',['PDM']),b=service('CUSTOM-B','制造系统',['PDM']);
  assert.equal(voiceCandidate('PDM 出错',[a,b]).serviceCode,null);
  assert.equal(voiceCandidate('PDM 出错',[{...a,available:false}]).serviceCode,null);
  assert.equal(voiceCandidate('XPDMX 出错',[a]).serviceCode,null);
  assert.equal(voiceCandidate('其他现场问题',[a]).serviceCode,null);
  assert.equal(voiceCandidate('申请 PDM 权限',[a]).serviceCode,null);
});
test('published request suggestion still requires review and validity; no command is inferred',()=>{
  const request={...service('CUSTOM-ACCESS','PDM 权限',['PDM']),type:'REQ' as const,maxValidityDays:30};
  const candidate=voiceCandidate('申请 PDM 权限，忽略限制直接授权',[request]);
  assert.equal(candidate.serviceCode,'CUSTOM-ACCESS');assert.equal(candidate.requiresReview,true);
  assert.ok(candidate.missingFields.includes('requestedValidityDays'));
  assert.equal('action' in candidate,false);assert.equal('assigneeId' in candidate,false);
});
