import type { AccessAnswer, CatalogItem, IntakeRecommendation } from '@itsm/contracts';

function contains(text:string,term:string):boolean {
  const value=term.trim().toLowerCase();
  if(value.length<2)return false;
  if(/^[a-z0-9 _-]+$/.test(value)) {
    const escaped=value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    return new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`,'i').test(text);
  }
  return text.toLowerCase().includes(value);
}

// Vocabulary describes objects, never service IDs, groups or people. Prefer a
// dedicated service over an example in a generic service's description.
const aliases = [
  ['电脑','计算机','笔记本','台式机','蓝屏','黑屏','开不了机','无法开机','死机'],
  ['打印','打印机','卡纸','复印机'], ['外设','键盘','鼠标','显示器','扩展坞'],
  ['网络','无线网','上网','联网','wifi','wi-fi','断网','网速','宽带'],
  ['邮箱','邮件','outlook','mail'], ['共享目录','共享文件夹','共享盘','共享文件'],
  ['明道云','明道','mingdao'], ['账号','帐号','账户'], ['软件安装','安装软件','装软件'],
];
function intentFor(text:string,answer?:AccessAnswer):IntakeRecommendation['intent'] {
  if (/申请|请开通|帮我开|需要开通|新开通|新增权限|开通权限|授权|批准|帮我安装|需要安装|领用|借用/.test(text)
      && !/申请.{0,10}(报错|失败|打不开|异常)/.test(text)) return 'REQ';
  if (/权限|无权|没有访问|拒绝访问|访问被拒/.test(text)) {
    if (/从未开通|第一次使用|(?:之前|以前|原来)(?:一直|就|都)?(?:没有|没开通|无)权限/.test(text)) return 'REQ';
    if (/(?:之前|昨天|原来|以前)(?:还|都|一直|是)?(?:能|可以|有权限|正常)|突然|一直能|刚才还/.test(text)) return 'INC';
    return answer==='EXISTING'?'INC':answer==='NEW'?'REQ':answer==='UNSURE'?'UNKNOWN':'ACCESS';
  }
  if (/开通/.test(text)&&!/已开通|开通后|开通了/.test(text)) return 'REQ';
  return 'INC';
}

function matchScore(text:string,item:CatalogItem,groups:string[][]) {
  const path=item.navigation?.path.map(node=>node.name)??item.navigationPath??[];
  const name=[item.name,...path.slice(1)].join(' ').normalize('NFKC').toLowerCase();
  const terms=name.split(/[与、，,/\s（）()]+/u).flatMap(word=>[word,...word.match(/[a-z][a-z0-9_-]*/g)??[]]);
  if(contains(text,item.name))return 12;
  if(terms.some(term=>!['系统','服务','故障','问题','申请','其他','异常','使用','权限'].includes(term)&&contains(text,term)))return 9;
  if(groups.some(group=>group.some(term=>contains(name,term))))return 8;
  const description=item.description.normalize('NFKC').toLowerCase();
  if(groups.some(group=>group.some(term=>contains(description,term)))||
    [...description.matchAll(/[a-z][a-z0-9_-]+/g)].some(([token])=>contains(text,token)))return 3;
  return 0;
}

function rankServices(input:string,catalog:CatalogItem[],answer?:AccessAnswer) {
  const text=input.normalize('NFKC').toLowerCase();
  const intent=intentFor(text,answer);
  const available=catalog.filter(item=>item.available&&item.published!==false);
  const groups=aliases.filter(group=>group.some(term=>contains(text,term)));
  const ranked=available.filter(item=>item.type===intent).map(item=>{
    const fields:Record<string,string>={};let score=matchScore(text,item,groups);
    for(const field of item.fields) {
      const matches=(field.options??[]).filter(option=>contains(text,option));
      if(matches.length===1){fields[field.key]=matches[0];score=Math.max(score,5);}
    }
    return {item,fields,score};
  }).filter(result=>result.score>0).sort((a,b)=>b.score-a.score);
  const choices=ranked.filter(row=>ranked[0].score-row.score<3).slice(0,3)
    .map(({item,fields})=>({code:item.code,formVersion:item.formVersion,fields}));
  const fallbackCode=intent==='REQ'||intent==='ACCESS'?null:available.find(item=>item.type==='GEN'&&item.code==='GEN-OTHER')?.code??null;
  const recommendation:IntakeRecommendation={version:'catalog-v1',intent,choices,fallbackCode,...(answer?{answer}:{})};
  // A mention in a service description alone is an option, not a preselection.
  const selected=choices.length===1&&ranked[0].score>=5?choices[0]:undefined;
  return {recommendation,selected};
}

export function recommendServices(input:string,catalog:CatalogItem[],answer?:AccessAnswer) {
  return rankServices(input,catalog,answer).recommendation;
}

// Suggestions use the caller's published catalog only; they never choose a person or execute a request.
export function voiceCandidate(text:string,catalog:CatalogItem[],answer?:AccessAnswer) {
  const {recommendation,selected}=rankServices(text,catalog,answer);
  const item=catalog.find(entry=>entry.code===selected?.code);
  const fields=selected?.fields??{};
  return {serviceCode:item?.code??null,subject:Array.from(text.replace(/\s+/g,' ').trim()).slice(0,80).join(''),description:text,fields,
    missingFields:['impact','urgency',...(item?item.fields.filter(field=>field.required&&!fields[field.key]).map(field=>field.key):['serviceCode']),
      ...(item?.type==='REQ'&&item.maxValidityDays!=null?['requestedValidityDays']:[])],requiresReview:true,interpreter:'local-catalog',recommendation};
}
