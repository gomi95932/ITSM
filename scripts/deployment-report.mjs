import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { environmentPaths, loadEnvironmentProfile, readRootPrivate } from './release-environment.mjs';

export function deploymentSummary(receipt,environment,requestId) {
  environmentPaths(environment);
  if (receipt?.environment!==environment || receipt.requestId!==requestId || !/^[a-f0-9]{32}$/.test(requestId??'')
    || !/^[a-f0-9]{40}$/.test(receipt.sha??'') || receipt.repository!=='gomi95932/ITSM'
    || !['running','succeeded','failed'].includes(receipt.status)) throw new Error('ENVIRONMENT_DEPLOYMENT_RECEIPT_REQUIRED');
  return {environment,requestId,sha:receipt.sha,status:receipt.status,phase:receipt.phase,
    startedAt:receipt.startedAt,completedAt:receipt.completedAt??null,
    error:receipt.status==='failed'&&/^[A-Z_]+$/.test(receipt.error??'')?receipt.error:null,
    automaticReadiness:receipt.enterpriseReadiness?.status??null,
    realUserAcceptance:receipt.userAcceptance??'not-verified'};
}

async function github(token,path,method,body) {
  const response=await fetch(`https://api.github.com/repos/gomi95932/ITSM/${path}`,{method,
    headers:{Authorization:`Bearer ${token}`,Accept:'application/vnd.github+json','Content-Type':'application/json',
      'X-GitHub-Api-Version':'2022-11-28'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(20000)});
  if (!response.ok) throw new Error('GITHUB_DEPLOYMENT_REPORT_FAILED');
  return response.status===204?null:response.json();
}

export async function deploymentReport(environment,requestId,{publish=false}={}) {
  const paths=environmentPaths(environment);
  if (!/^[a-f0-9]{32}$/.test(requestId??'')) throw new Error('EXACT_DEPLOYMENT_REQUEST_ID_REQUIRED');
  const receipt=JSON.parse(await readRootPrivate(join(paths.executions,`${requestId}.json`)));
  const summary=deploymentSummary(receipt,environment,requestId);
  if (!publish) return summary;
  const profile=await loadEnvironmentProfile(environment);
  const token=(await readRootPrivate(`/etc/itsm/${environment}/github-deployments-write.token`,8192)).trim();
  if (!token||/[\r\n]/.test(token)) throw new Error('GITHUB_REPORT_IDENTITY_REQUIRED');
  const lock=join(paths.executions,`${requestId}.report.lock`),recordPath=join(paths.executions,`${requestId}.github.json`);
  await mkdir(lock,{mode:0o700});
  try {
    let record;
    try { record=JSON.parse(await readRootPrivate(recordPath)); }
    catch(error) { if(error.code!=='ENOENT') throw error; }
    if (!record) {
      // Persist intent before POST; an ambiguous network failure must be reconciled, not duplicated automatically.
      record={version:1,environment,requestId,sha:receipt.sha,status:'creating'};
      await writeFile(recordPath,`${JSON.stringify(record)}\n`,{flag:'wx',mode:0o600});
      const deployment=await github(token,'deployments','POST',{ref:receipt.sha,environment,
        auto_merge:false,required_contexts:[],description:`ITSM approved deployment ${requestId}`,
        transient_environment:environment==='development',production_environment:environment==='production',
        payload:{requestId,runId:receipt.runId,artifactDigest:receipt.artifactDigest}});
      if (!Number.isSafeInteger(deployment.id)||deployment.id<1) throw new Error('GITHUB_DEPLOYMENT_REPORT_FAILED');
      record={...record,deploymentId:deployment.id,status:'created'};
      const temporary=`${recordPath}.tmp`;
      await writeFile(temporary,`${JSON.stringify(record)}\n`,{flag:'wx',mode:0o600}); await rename(temporary,recordPath);
    }
    if (record.environment!==environment||record.requestId!==requestId||record.sha!==receipt.sha
      ||!Number.isSafeInteger(record.deploymentId)) throw new Error('GITHUB_REPORT_RECONCILIATION_REQUIRED');
    const state=receipt.status==='succeeded'?'success':receipt.status==='failed'?'failure':'in_progress';
    await github(token,`deployments/${record.deploymentId}/statuses`,'POST',{state,
      environment_url:profile.publicOrigin,auto_inactive:false,
      description:`${summary.phase}; real-person acceptance: ${summary.realUserAcceptance}`.slice(0,140)});
    return {...summary,githubDeploymentId:record.deploymentId,reportedState:state};
  } finally { await rm(lock,{recursive:true}); }
}

if (process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const [environment,requestId,...extra]=process.argv.slice(2);
  Promise.resolve().then(()=>{
    if (extra.length&&!(extra.length===1&&extra[0]==='--publish')) throw new Error('INVALID_REPORT_ARGUMENT');
    return deploymentReport(environment,requestId,{publish:extra.length===1});
  }).then(value=>console.log(JSON.stringify(value))).catch(error=>{
    console.error(/^[A-Z_]+$/.test(error?.message??'')?error.message:'DEPLOYMENT_REPORT_FAILED'); process.exitCode=1;
  });
}
