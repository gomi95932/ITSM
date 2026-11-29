import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';
import { networkInterfaces } from 'node:os';

export const environmentReleaseFiles=Object.freeze(['scripts/release-environment.mjs','scripts/release-policy.mjs',
  'scripts/execute-approved-deployment.mjs','scripts/record-development-acceptance.mjs',
  'scripts/deployment-report.mjs','scripts/drain-deployment-queue.mjs','scripts/approval-ingestion.mjs']);

export function validateEnvironmentRelease(manifest) {
  if (manifest.environmentReleaseVersion!==1||environmentReleaseFiles.some(path=>!manifest.files?.some(file=>file.path===path)))
    throw new Error('ENVIRONMENT_AWARE_RELEASE_REQUIRED');
}

export function environmentPaths(environment) {
  if (!['development','production'].includes(environment)) throw new Error('EXPLICIT_RELEASE_ENVIRONMENT_REQUIRED');
  const root=environment==='production'?'/opt/itsm-prod':'/opt/itsm';
  return Object.freeze({environment,root,project:environment==='production'?'itsm-prod':'itsm-dev',
    tools:`${root}/tools/release`,releases:`${root}/releases`,
    approvals:`${root}/shared/deployment-approvals`,promotionApprovals:`${root}/shared/release-approvals`,
    executions:`${root}/shared/deployment-executions`,state:`${root}/shared/release-state`,
    acceptance:`${root}/shared/development-acceptance`,env:`${root}/shared/${environment}.env`,
    profile:`/etc/itsm/environments/${environment}.json`,token:`/etc/itsm/${environment}/github-actions-read.token`});
}

export async function requireRootOwnedPath(path,{directory=false,privateFile=false}={}) {
  if (!isAbsolute(path) || resolve(path)!==path) throw new Error('TRUSTED_ROOT_PATH_REQUIRED');
  let cursor=path,leaf=true;
  while (true) {
    const info=await lstat(cursor);
    if (info.uid!==0 || (info.mode&0o022) || info.isSymbolicLink()
      || (leaf&&!directory ? !info.isFile()||info.nlink!==1 : !info.isDirectory())
      || (leaf&&privateFile&&(info.mode&0o077))) throw new Error('TRUSTED_ROOT_PATH_REQUIRED');
    if (cursor==='/') break;
    cursor=dirname(cursor); leaf=false;
  }
  if (await realpath(path)!==path) throw new Error('TRUSTED_ROOT_PATH_REQUIRED');
}

export async function readRootPrivate(path,limit=1024*1024) {
  await requireRootOwnedPath(path,{privateFile:true});
  const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
  try {
    const stat=await file.stat();
    if (stat.uid!==0 || !stat.isFile() || stat.nlink!==1 || (stat.mode&0o077) || stat.size>limit)
      throw new Error('PRIVATE_ROOT_FILE_REQUIRED');
    return await file.readFile('utf8');
  } finally { await file.close(); }
}

export function validateEnvironmentProfile(profile,environment,interfaces=networkInterfaces()) {
  const paths=environmentPaths(environment);
  let origin,peer;
  try { origin=new URL(profile?.publicOrigin); peer=new URL(profile?.peerPublicOrigin); }
  catch { throw new Error('DISTINCT_ENVIRONMENT_HTTPS_ORIGINS_REQUIRED'); }
  const validOrigin=url=>url.protocol==='https:'&&!url.username&&!url.password&&!url.search&&!url.hash&&url.pathname==='/'
    &&!['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  if (!validOrigin(origin)||!validOrigin(peer)||origin.origin===peer.origin)
    throw new Error('DISTINCT_ENVIRONMENT_HTTPS_ORIGINS_REQUIRED');
  if (profile.version!==1 || profile.environment!==environment || profile.project!==paths.project
    || !['off',environment==='production'?'live':'pilot'].includes(profile.notificationPolicy)
    || !Object.values(interfaces).flat().some(address=>!address.internal&&address.address===profile.hostAddress))
    throw new Error('RELEASE_ENVIRONMENT_HOST_MISMATCH');
  return {...profile,publicOrigin:origin.origin,peerPublicOrigin:peer.origin};
}

export async function loadEnvironmentProfile(environment) {
  const paths=environmentPaths(environment);
  return validateEnvironmentProfile(JSON.parse(await readRootPrivate(paths.profile,16384)),environment);
}

export function validateEnvironmentConfig(config,profile) {
  const paths=environmentPaths(profile.environment);
  if (config.name!==paths.project) throw new Error('UNEXPECTED_COMPOSE_PROJECT');
  for (const service of ['api','worker','migrate']) {
    const env=config.services?.[service]?.environment;
    if (env?.ITSM_ENVIRONMENT!==profile.environment || env.NODE_ENV!=='production')
      throw new Error('MANAGED_ENVIRONMENT_IDENTITY_REQUIRED');
  }
  const api=config.services.api.environment,worker=config.services.worker.environment;
  if (api.ITSM_PUBLIC_URL!==profile.publicOrigin || worker.ITSM_PUBLIC_URL!==profile.publicOrigin)
    throw new Error('ENVIRONMENT_PUBLIC_ORIGIN_MISMATCH');
  if (api.ENABLE_DEV_AUTH!=='false' || api.COOKIE_SECURE!=='true'
    || config.services.migrate.environment.ITSM_SEED_DEV_DATA!=='false')
    throw new Error('MANAGED_ENVIRONMENT_DEV_FEATURES_FORBIDDEN');
  if (profile.notificationPolicy==='off' && worker.ENABLE_LIVE_NOTIFICATIONS!=='false')
    throw new Error('ENVIRONMENT_NOTIFICATION_POLICY_MISMATCH');
  if (profile.notificationPolicy!=='off' && worker.ENABLE_LIVE_NOTIFICATIONS!=='true')
    throw new Error('ENVIRONMENT_NOTIFICATION_POLICY_MISMATCH');
  if (profile.notificationPolicy==='pilot' && !/^[A-Za-z0-9_-]+(?:,[A-Za-z0-9_-]+)*$/.test(worker.DINGTALK_PILOT_USER_IDS??''))
    throw new Error('DEVELOPMENT_NOTIFICATION_PILOT_REQUIRED');
  // Managed releases only use project-owned named volumes and networks, never host/external data mounts.
  for (const [key,volume] of Object.entries(config.volumes??{}))
    if (volume.external || volume.name!==`${paths.project}_${key}` || volume.driver_opts)
      throw new Error('ENVIRONMENT_STORAGE_ISOLATION_REQUIRED');
  for (const [key,network] of Object.entries(config.networks??{}))
    if (network.external || network.name!==`${paths.project}_${key}`)
      throw new Error('ENVIRONMENT_NETWORK_ISOLATION_REQUIRED');
  for (const service of Object.values(config.services)) {
    if (service.network_mode || service.privileged || service.pid || service.ipc==='host'
      || service.volumes?.some(volume=>volume.type!=='volume'||!Object.hasOwn(config.volumes??{},volume.source)))
      throw new Error('ENVIRONMENT_STORAGE_ISOLATION_REQUIRED');
  }
}
