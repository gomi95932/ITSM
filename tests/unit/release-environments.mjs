import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { environmentPaths, environmentReleaseFiles, validateEnvironmentConfig, validateEnvironmentProfile,
  validateEnvironmentRelease } from '../../scripts/release-environment.mjs';
import { credentialFingerprints, realAcceptanceChecks, validateDevelopmentAcceptance, validateMigrationReview,
  validateProductionApproval } from '../../scripts/release-policy.mjs';
import { deploymentSummary } from '../../scripts/deployment-report.mjs';
import { validateDeploymentApproval } from '../../scripts/execute-approved-deployment.mjs';
import { validateConfig, validateRuntimeContainer } from '../../scripts/release.mjs';

const hash=value=>createHash('sha256').update(value).digest('hex');
const now=Date.parse('2026-11-28T12:00:00Z'),sha='a'.repeat(40),requestId='d'.repeat(32);
const images=Object.fromEntries(['api','web','worker','postgres','redis'].map(name=>
  [name,`ghcr.io/gomi95932/itsm-${name}@sha256:${'b'.repeat(64)}`]));
const interfaces={eth0:[{address:'192.0.2.10',internal:false}]};
const profile={version:1,environment:'development',project:'itsm-dev',hostAddress:'192.0.2.10',
  publicOrigin:'https://test.example.com',peerPublicOrigin:'https://prod.example.com',notificationPolicy:'pilot'};
const configFor=(environment='development')=>{
  const {project}=environmentPaths(environment);
  const identity={ITSM_ENVIRONMENT:environment,NODE_ENV:'production'};
  return {name:project,services:{
    api:{environment:{...identity,ENABLE_DEV_AUTH:'false',COOKIE_SECURE:'true',
      ITSM_PUBLIC_URL:environment==='development'?profile.publicOrigin:profile.peerPublicOrigin,
      DINGTALK_APP_KEY:`${environment}-app`,DINGTALK_APP_SECRET:`${environment}-secret`}},
    worker:{environment:{...identity,ITSM_PUBLIC_URL:environment==='development'?profile.publicOrigin:profile.peerPublicOrigin,
      ENABLE_LIVE_NOTIFICATIONS:'true',DINGTALK_PILOT_USER_IDS:'pilot-a,pilot-b'}},
    migrate:{environment:{...identity,ITSM_SEED_DEV_DATA:'false'}},
    db:{environment:{POSTGRES_PASSWORD:`${environment}-database-password-long-enough`}},
    redis:{environment:{ITSM_REDIS_PASSWORD:`${environment}-redis-password-long-enough`}},
    web:{ports:[{host_ip:'127.0.0.1',published:'8088'}]},
  },volumes:{itsm_pgdata:{name:`${project}_itsm_pgdata`}},networks:{itsm_backend:{name:`${project}_itsm_backend`,internal:true}}};
};
const selection={sha,runId:123,runAttempt:2,artifactId:456,artifactDigest:`sha256:${'c'.repeat(64)}`,images};
const acceptance=()=>({version:1,kind:'development-real-acceptance',environment:'development',status:'passed',
  repository:'gomi95932/ITSM',...selection,configurationSha256:'e'.repeat(64),acceptedBy:'test-admin',acceptanceRef:'UAT-001',
  testTicketRefs:['ITSM-00000123'],startedAt:'2026-11-28T09:00:00Z',completedAt:'2026-11-28T11:00:00Z',
  stability:{status:'passed',durationSeconds:1800,evidenceRef:'STABILITY-001'},
  credentialFingerprints:credentialFingerprints(configFor()),
  checks:{...Object.fromEntries(realAcceptanceChecks.map(name=>[name,'passed'])),'oa-approval':'not-applicable'},
  oaNotApplicableReason:'OA requests are disabled in this release'});

test('environment identities reject implicit or attacker-controlled paths and isolate all release state',()=>{
  for (const value of [null,undefined,'prod','../production','Production'])
    assert.throws(()=>environmentPaths(value),/EXPLICIT_RELEASE_ENVIRONMENT_REQUIRED/);
  const dev=environmentPaths('development'),prod=environmentPaths('production');
  for (const key of ['root','project','tools','releases','approvals','promotionApprovals','executions','state','env','token','profile','acceptance'])
    assert.notEqual(dev[key],prod[key],key);
  assert.equal(prod.root,'/opt/itsm-prod');assert.equal(dev.root,'/opt/itsm');
});

test('managed releases require the complete hashed environment toolset and capability version',()=>{
  const manifest={environmentReleaseVersion:1,files:environmentReleaseFiles.map(path=>({path}))};
  validateEnvironmentRelease(manifest);
  assert.throws(()=>validateEnvironmentRelease({...manifest,environmentReleaseVersion:undefined}));
  for (const path of environmentReleaseFiles)
    assert.throws(()=>validateEnvironmentRelease({...manifest,files:manifest.files.filter(file=>file.path!==path)}));
});

test('profiles bind exact host, project and distinct HTTPS origins',()=>{
  assert.equal(validateEnvironmentProfile(profile,'development',interfaces).publicOrigin,profile.publicOrigin);
  for (const changes of [{hostAddress:'192.0.2.11'},{project:'itsm-prod'},{environment:'production'},
    {notificationPolicy:'live'},{publicOrigin:'http://test.example.com'},{publicOrigin:profile.peerPublicOrigin},
    {publicOrigin:'https://test.example.com/path'},{peerPublicOrigin:'https://user:secret@prod.example.com'}])
    assert.throws(()=>validateEnvironmentProfile({...profile,...changes},'development',interfaces));
  assert.throws(()=>validateEnvironmentProfile(profile,'development',{lo:[{address:profile.hostAddress,internal:true}]}));
});

test('managed development and production configs enforce identity, secure auth and owned storage',()=>{
  validateEnvironmentConfig(configFor(),profile);assert.equal(validateConfig(configFor(),'itsm-dev'),8088);
  const production={...profile,environment:'production',project:'itsm-prod',notificationPolicy:'live',
    publicOrigin:profile.peerPublicOrigin,peerPublicOrigin:profile.publicOrigin};
  validateEnvironmentConfig(configFor('production'),production);
  assert.equal(validateConfig(configFor('production'),'itsm-prod'),8088);
  for (const mutate of [
    c=>{c.services.api.environment.ITSM_ENVIRONMENT='production';},
    c=>{c.services.worker.environment.ITSM_PUBLIC_URL=profile.peerPublicOrigin;},
    c=>{c.services.api.environment.ENABLE_DEV_AUTH='true';},
    c=>{c.services.migrate.environment.ITSM_SEED_DEV_DATA='true';},
    c=>{c.services.worker.environment.DINGTALK_PILOT_USER_IDS='';},
    c=>{c.volumes.itsm_pgdata.external=true;},c=>{c.volumes.itsm_pgdata.name='itsm-prod_itsm_pgdata';},
    c=>{c.networks.itsm_backend.external=true;},
    c=>{c.services.api.volumes=[{type:'bind',source:'/opt/itsm-prod',target:'/data'}];},
    c=>{c.services.api.network_mode='host';},
    c=>{c.services.api.privileged=true;},
  ]) {const c=configFor();mutate(c);assert.throws(()=>validateEnvironmentConfig(c,profile));}
  const off={...profile,notificationPolicy:'off'},c=configFor();
  assert.throws(()=>validateEnvironmentConfig(c,off),/NOTIFICATION_POLICY/);
  c.services.worker.environment.ENABLE_LIVE_NOTIFICATIONS='false';validateEnvironmentConfig(c,off);
});

test('runtime project validation never accepts a healthy container from the other environment',()=>{
  const image=`sha256:${'b'.repeat(64)}`,container={Image:image,Config:{Labels:{
    'com.docker.compose.project':'itsm-prod','com.docker.compose.service':'api','com.docker.compose.oneoff':'False'}},
    State:{Running:true,Health:{Status:'healthy'}}};
  validateRuntimeContainer(container,image,'api','itsm-prod');
  assert.throws(()=>validateRuntimeContainer(container,image,'api','itsm-dev'),/SCOPE_MISMATCH/);
});

test('acceptance binds exact SHA, all five digests, run attempt, source artifact and real workflow checks',()=>{
  validateDevelopmentAcceptance(acceptance(),selection,now);
  for (const changes of [{status:'pending'},{environment:'production'},{sha:'f'.repeat(40)},{runId:124},
    {runAttempt:1},{artifactId:789},{artifactDigest:`sha256:${'f'.repeat(64)}`},{images:{...images,redis:'latest'}},
    {configurationSha256:null},{acceptedBy:''},{testTicketRefs:[]},{credentialFingerprints:{}},
    {stability:{status:'passed',durationSeconds:1799,evidenceRef:'test'}},
    {startedAt:'2026-11-28T10:59:00Z'},
    {completedAt:'2026-11-29T00:00:00Z'},{completedAt:'2026-11-19T00:00:00Z'},
    {checks:{...acceptance().checks,'real-notification-delivery':'pending'}},
    {oaNotApplicableReason:''}])
    assert.throws(()=>validateDevelopmentAcceptance({...acceptance(),...changes},selection,now),/EXACT_REAL_DEVELOPMENT_ACCEPTANCE_REQUIRED/);
  for (const check of realAcceptanceChecks) {
    const e=acceptance();delete e.checks[check];assert.throws(()=>validateDevelopmentAcceptance(e,selection,now));
  }
});

test('credential fingerprints never include cleartext and change independently between environments',()=>{
  const dev=credentialFingerprints(configFor()),prod=credentialFingerprints(configFor('production'));
  for (const key of Object.keys(dev)) {assert.match(dev[key],/^[a-f0-9]{64}$/);assert.notEqual(dev[key],prod[key]);}
  assert.equal(JSON.stringify(dev).includes('development-app'),false);
});

test('production approvals cannot use synthetic acceptance or omit the dev evidence digest',()=>{
  const approval={version:1,repository:'gomi95932/ITSM',ref:'refs/heads/main',...selection,artifactSize:100,
    requestId,operation:'deploy-production',environment:'production',verifyDevelopment:false,verifyEnterpriseUat:true,
    configurationSha256:'e'.repeat(64),developmentAcceptanceSha256:hash(JSON.stringify(acceptance())),expectedCurrentSha:null,
    approvedBy:'operator',approvalRef:'CHG-001',approvedAt:'2026-11-28T11:00:00Z',expiresAt:'2026-11-28T13:00:00Z'};
  assert.equal(validateDeploymentApproval(approval,requestId,now),approval);
  for (const changes of [{environment:'development'},{verifyDevelopment:true},{verifyEnterpriseUat:false},
    {developmentAcceptanceSha256:undefined},{configurationSha256:undefined}])
    assert.throws(()=>validateProductionApproval({...approval,...changes}),/EXACT_PRODUCTION/);
});

test('destructive migrations require separate approval and an approved maintenance window',()=>{
  const manifest={schemaFingerprint:'a'.repeat(64)};
  const review={schemaFingerprint:manifest.schemaFingerprint,classification:'additive',reviewedBy:'reviewer',
    changeRef:'CHG-001',recoveryStrategy:'stop-and-approved-restore'};
  validateMigrationReview(review,manifest);
  assert.throws(()=>validateMigrationReview({...review,classification:'destructive'},manifest));
  validateMigrationReview({...review,classification:'destructive',destructiveApprovalRef:'DB-CHG-001',maintenanceWindowApproved:true},manifest);
  assert.throws(()=>validateMigrationReview({...review,schemaFingerprint:'b'.repeat(64)},manifest));
  assert.throws(()=>validateMigrationReview({...review,recoveryStrategy:'automatic-database-rollback'},manifest));
});

test('result reporting is allowlisted and never converts readiness into real-person acceptance',()=>{
  const summary=deploymentSummary({repository:'gomi95932/ITSM',environment:'production',requestId,sha,status:'succeeded',
    phase:'complete',enterpriseReadiness:{status:'passed'},userAcceptance:'pending',secret:'do-not-export'},'production',requestId);
  assert.equal(summary.realUserAcceptance,'pending');assert.equal(summary.automaticReadiness,'passed');
  assert.equal(Object.hasOwn(summary,'secret'),false);
  assert.throws(()=>deploymentSummary({...summary,repository:'gomi95932/ITSM'},'development',requestId));
});
