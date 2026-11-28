import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { environmentPaths, loadEnvironmentProfile, readRootPrivate, requireRootOwnedPath, validateEnvironmentConfig } from './release-environment.mjs';
import { credentialFingerprints, validateDevelopmentAcceptance } from './release-policy.mjs';
import { validateConfig, validateRelease, validateRuntimeContainer } from './release.mjs';

export async function recordDevelopmentAcceptance(requestId) {
  if (process.getuid?.()!==0||process.geteuid?.()!==0) throw new Error('ROOT_ACCEPTANCE_RECORD_REQUIRED');
  if (!/^[a-f0-9]{32}$/.test(requestId??'')) throw new Error('EXACT_DEPLOYMENT_REQUEST_ID_REQUIRED');
  const paths=environmentPaths('development');
  await requireRootOwnedPath(paths.executions,{directory:true,privateFile:true});
  const lock=join(paths.executions,'operation.lock');
  await mkdir(lock,{mode:0o700});
  try { return await recordLockedAcceptance(requestId,paths); }
  finally { await rm(lock,{recursive:true}); }
}

async function recordLockedAcceptance(requestId,paths) {
  const profile=await loadEnvironmentProfile('development');
  const receipt=JSON.parse(await readRootPrivate(join(paths.executions,`${requestId}.json`)));
  const currentText=await readRootPrivate(join(paths.state,'current.json'));
  const current=JSON.parse(currentText);
  const inputText=await readRootPrivate(join(paths.acceptance,`${requestId}.input.json`));
  const input=JSON.parse(inputText);
  const deploymentCompleted=Date.parse(receipt.completedAt),acceptanceStarted=Date.parse(input.startedAt);
  if (receipt.environment!=='development'||receipt.status!=='succeeded'||receipt.operation!=='deploy-enterprise-uat'
    ||receipt.sha!==current.sha||current.environment!=='development'||current.configurationSha256!==receipt.configurationSha256
    ||![deploymentCompleted,acceptanceStarted].every(Number.isFinite)
    ||acceptanceStarted<deploymentCompleted) throw new Error('DEPLOYED_DEVELOPMENT_BASELINE_REQUIRED');
  const bundle=join(paths.releases,current.sha);
  if (![bundle,`${bundle}/`].includes(current.bundlePath)) throw new Error('FIXED_ENVIRONMENT_PATHS_REQUIRED');
  const manifest=await validateRelease(bundle,current.sha);
  const configText=await readRootPrivate(paths.env,65536);
  const configurationSha256=createHash('sha256').update(configText).digest('hex');
  if (configurationSha256!==receipt.configurationSha256) throw new Error('DEVELOPMENT_ACCEPTANCE_CONFIGURATION_CHANGED');
  await requireRootOwnedPath('/usr/bin/docker');
  const config=JSON.parse(execFileSync('/usr/bin/docker',['compose','--project-name',paths.project,'--env-file',paths.env,
    '-f',join(bundle,'infra/compose/compose.yaml'),'config','--format','json'],{
    encoding:'utf8',maxBuffer:1024*1024,timeout:30000,stdio:['ignore','pipe','ignore'],
    env:{PATH:'/usr/bin:/bin',HOME:'/root',DOCKER_HOST:'unix:///var/run/docker.sock',DOCKER_CONFIG:'/root/.docker'},
  }));
  validateConfig(config,paths.project); validateEnvironmentConfig(config,profile);
  if (Object.entries(manifest.images).some(([name,image])=>receipt.images?.[name]!==image||current.images?.[name]!==image))
    throw new Error('DEVELOPMENT_ACCEPTANCE_IMAGE_MISMATCH');
  const docker=args=>execFileSync('/usr/bin/docker',args,{encoding:'utf8',maxBuffer:1024*1024,timeout:30000,
    stdio:['ignore','pipe','ignore'],env:{PATH:'/usr/bin:/bin',HOME:'/root',
      DOCKER_HOST:'unix:///var/run/docker.sock',DOCKER_CONFIG:'/root/.docker'}}).trim();
  for (const [service,name] of Object.entries({db:'postgres',redis:'redis',api:'api',worker:'worker',web:'web'})) {
    const id=docker(['compose','--project-name',paths.project,'--env-file',paths.env,
      '-f',join(bundle,'infra/compose/compose.yaml'),'ps','--status','running','-q',service]);
    if (!/^[a-f0-9]{12,64}$/.test(id)) throw new Error('SINGLE_RUNNING_CONTAINER_REQUIRED');
    const expected=docker(['image','inspect',manifest.images[name],'--format','{{.Id}}']);
    const actual=JSON.parse(docker(['container','inspect',id]));
    if (!Array.isArray(actual)||actual.length!==1) throw new Error('SINGLE_RUNNING_CONTAINER_REQUIRED');
    validateRuntimeContainer(actual[0],expected,service,paths.project);
  }
  const evidence={...input,version:1,kind:'development-real-acceptance',environment:'development',repository:'gomi95932/ITSM',
    sha:current.sha,runId:receipt.runId,runAttempt:receipt.runAttempt,artifactId:receipt.artifactId,artifactDigest:receipt.artifactDigest,
    images:manifest.images,configurationSha256,credentialFingerprints:credentialFingerprints(config),deploymentRequestId:requestId};
  validateDevelopmentAcceptance(evidence,{...receipt,images:manifest.images});
  if (await readRootPrivate(join(paths.state,'current.json'))!==currentText||await readRootPrivate(paths.env,65536)!==configText
    ||await readRootPrivate(join(paths.acceptance,`${requestId}.input.json`))!==inputText)
    throw new Error('DEVELOPMENT_ACCEPTANCE_BASELINE_CHANGED');
  await requireRootOwnedPath(paths.acceptance,{directory:true,privateFile:true});
  const text=`${JSON.stringify(evidence,null,2)}\n`;
  const path=join(paths.acceptance,`${current.sha}.json`);
  await writeFile(path,text,{flag:'wx',mode:0o600});
  return {status:'recorded',path,sha:current.sha,sha256:createHash('sha256').update(text).digest('hex')};
}

if (process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const [requestId,...extra]=process.argv.slice(2);
  Promise.resolve().then(()=>{
    if (extra.length) throw new Error('EXACT_DEPLOYMENT_REQUEST_ID_REQUIRED');
    return recordDevelopmentAcceptance(requestId);
  }).then(value=>console.log(JSON.stringify(value))).catch(error=>{
    console.error(/^[A-Z_]+$/.test(error?.message??'')?error.message:'ACCEPTANCE_RECORD_FAILED');process.exitCode=1;
  });
}
