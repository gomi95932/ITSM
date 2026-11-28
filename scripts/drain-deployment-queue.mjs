import { mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { environmentPaths, loadEnvironmentProfile, readRootPrivate, requireRootOwnedPath } from './release-environment.mjs';
import { promoteRelease } from './promote-release.mjs';
import { executeApprovedDeployment, validateDeploymentApproval } from './execute-approved-deployment.mjs';
import { deploymentReport } from './deployment-report.mjs';

async function existsPrivate(path) {
  try { await readRootPrivate(path); return true; }
  catch(error) { if (error.code==='ENOENT') return false; throw error; }
}

async function writeOutcome(path,value) {
  const temporary=`${path}.${process.pid}.tmp`;
  await writeFile(temporary,`${JSON.stringify(value,null,2)}\n`,{flag:'wx',mode:0o600});
  await rename(temporary,path);
}

export async function drainDeploymentQueue(environment,{report=false}={}) {
  if (process.getuid?.()!==0||process.geteuid?.()!==0) throw new Error('ROOT_DEPLOYMENT_REQUIRED');
  const paths=environmentPaths(environment);
  await loadEnvironmentProfile(environment);
  for (const directory of [paths.approvals,paths.executions])
    await requireRootOwnedPath(directory,{directory:true,privateFile:true});
  const blockedPath=join(paths.executions,'queue-blocked.json');
  if (await existsPrivate(blockedPath)) throw new Error('DEPLOYMENT_QUEUE_REQUIRES_RECOVERY_ACKNOWLEDGEMENT');
  const lock=join(paths.executions,'queue.lock');
  await mkdir(lock,{mode:0o700});
  const results=[];
  try {
    const names=(await readdir(paths.approvals)).filter(name=>/^[a-f0-9]{32}\.json$/.test(name)).sort();
    for (const name of names) {
      const requestId=name.slice(0,-5),outcomePath=join(paths.executions,`${requestId}.queue.json`);
      const receiptPath=join(paths.executions,name);
      const prior=await existsPrivate(outcomePath)?JSON.parse(await readRootPrivate(outcomePath)):
        await existsPrivate(receiptPath)?JSON.parse(await readRootPrivate(receiptPath)):null;
      if (prior) {
        if (prior.status==='succeeded') continue;
        await writeFile(blockedPath,`${JSON.stringify({requestId,error:'UNRECONCILED_DEPLOYMENT_ATTEMPT',at:new Date().toISOString()})}\n`,{flag:'wx',mode:0o600});
        throw new Error('DEPLOYMENT_QUEUE_REQUIRES_RECOVERY_ACKNOWLEDGEMENT');
      }
      let outcome={environment,requestId,status:'running',startedAt:new Date().toISOString()};
      await writeFile(outcomePath,`${JSON.stringify(outcome)}\n`,{flag:'wx',mode:0o600});
      try {
        const approval=validateDeploymentApproval(JSON.parse(await readRootPrivate(join(paths.approvals,name))),requestId);
        if (approval.environment!==environment) throw new Error('DEPLOYMENT_ENVIRONMENT_MISMATCH');
        if (!(await existsPrivate(join(paths.releases,`${approval.sha}.promotion.json`))))
          await promoteRelease({sha:approval.sha,runId:approval.runId},{paths:{...paths,approvals:paths.promotionApprovals}});
        const receipt=await executeApprovedDeployment(requestId,{paths});
        outcome={...outcome,status:receipt.status,completedAt:receipt.completedAt};
        if (report) {
          try { outcome.github=await deploymentReport(environment,requestId,{publish:true}); }
          catch(error) { outcome.reportError=/^[A-Z_]+$/.test(error?.message??'')?error.message:'DEPLOYMENT_REPORT_FAILED'; }
        }
      } catch(error) {
        outcome={...outcome,status:'failed',completedAt:new Date().toISOString(),
          error:/^[A-Z_]+$/.test(error?.message??'')?error.message:'DEPLOYMENT_QUEUE_FAILED'};
        if (report&&await existsPrivate(receiptPath)) {
          try { outcome.github=await deploymentReport(environment,requestId,{publish:true}); }
          catch(reportError) { outcome.reportError=/^[A-Z_]+$/.test(reportError?.message??'')?reportError.message:'DEPLOYMENT_REPORT_FAILED'; }
        }
      }
      await writeOutcome(outcomePath,outcome);
      results.push(outcome);
      // A failed request blocks the batch. Recovery uses a new approval and an explicitly checked baseline.
      if (outcome.status==='failed') {
        await writeFile(blockedPath,`${JSON.stringify({requestId,error:outcome.error,at:outcome.completedAt})}\n`,{flag:'wx',mode:0o600});
        break;
      }
    }
    return results;
  } finally { await rm(lock,{recursive:true}); }
}

if (process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const [environment,...extra]=process.argv.slice(2);
  Promise.resolve().then(()=>{
    const paths=environmentPaths(environment);
    if (dirname(fileURLToPath(import.meta.url))!==paths.tools||extra.length&&!(extra.length===1&&extra[0]==='--report'))
      throw new Error('INSTALLED_FIXED_DEPLOYMENT_ENTRY_REQUIRED');
    return drainDeploymentQueue(environment,{report:extra.length===1});
  }).then(value=>{console.log(JSON.stringify(value));if(value.some(result=>result.status==='failed'))process.exitCode=1;}).catch(error=>{
    console.error(/^[A-Z_]+$/.test(error?.message??'')?error.message:'DEPLOYMENT_QUEUE_FAILED');process.exitCode=1;
  });
}
