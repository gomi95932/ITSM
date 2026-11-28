import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { readRootPrivate } from './release-environment.mjs';

const images=['api','web','worker','postgres','redis'];
export const realAcceptanceChecks=Object.freeze(['real-sign-in','real-notification-delivery','ticket-submit',
  'ticket-routing','engineer-processing','requester-confirmation','ticket-closed','primary-backup-escalation']);
const hash=text=>createHash('sha256').update(text).digest('hex');
const validPerson=value=>typeof value==='string'&&/^[^\r\n]{1,120}$/.test(value);

export function credentialFingerprints(config) {
  const api=config.services.api.environment;
  const values={database:config.services.db.environment.POSTGRES_PASSWORD,
    redis:config.services.redis.environment.ITSM_REDIS_PASSWORD,
    dingtalkApplication:api.DINGTALK_APP_KEY,
    dingtalkSecret:api.DINGTALK_APP_SECRET,
    ...(api.ENABLE_ATTACHMENTS==='true'?{attachmentSigning:api.ATTACHMENT_SIGNING_KEY}:{})};
  if (Object.values(values).some(value=>typeof value!=='string'||!value.length))
    throw new Error('ENVIRONMENT_CREDENTIAL_FINGERPRINTS_REQUIRED');
  return Object.fromEntries(Object.entries(values).map(([key,value])=>[key,hash(value)]));
}

export function validateDevelopmentAcceptance(evidence,selection,now=Date.now()) {
  const started=Date.parse(evidence?.startedAt),completed=Date.parse(evidence?.completedAt);
  if (evidence?.version!==1 || evidence.kind!=='development-real-acceptance' || evidence.environment!=='development'
    || evidence.status!=='passed' || evidence.repository!=='gomi95932/ITSM' || evidence.sha!==selection.sha
    || ['runId','runAttempt','artifactId','artifactDigest'].some(key=>evidence[key]!==selection[key])
    || !/^[a-f0-9]{64}$/.test(evidence.configurationSha256??'') || !validPerson(evidence.acceptedBy)
    || !validPerson(evidence.acceptanceRef) || !Array.isArray(evidence.testTicketRefs) || !evidence.testTicketRefs.length
    || evidence.testTicketRefs.some(ref=>!/^ITSM-[0-9]+$/.test(ref))
    || images.some(name=>evidence.images?.[name]!==selection.images?.[name])
    || !/^[a-f0-9]{40}$/.test(evidence.sha??'')
    || ['runId','runAttempt','artifactId'].some(key=>!Number.isSafeInteger(evidence[key])||evidence[key]<1)
    || !/^sha256:[a-f0-9]{64}$/.test(evidence.artifactDigest??'')
    || images.some(name=>!new RegExp(`^ghcr\\.io/gomi95932/itsm-${name}@sha256:[a-f0-9]{64}$`).test(evidence.images?.[name]??''))
    || ['database','redis','dingtalkApplication','dingtalkSecret'].some(key=>!/^[a-f0-9]{64}$/.test(evidence.credentialFingerprints?.[key]??''))
    || ![started,completed,now].every(Number.isFinite) || started>completed || completed>now
    || now-completed>7*24*60*60*1000 || evidence.stability?.status!=='passed'
    || !Number.isFinite(evidence.stability?.durationSeconds) || evidence.stability.durationSeconds<1800
    || evidence.stability.durationSeconds*1000>completed-started
    || !validPerson(evidence.stability.evidenceRef)
    || realAcceptanceChecks.some(check=>evidence.checks?.[check]!=='passed')
    || !['passed','not-applicable'].includes(evidence.checks?.['oa-approval'])
    || (evidence.checks?.['oa-approval']==='not-applicable'&&!validPerson(evidence.oaNotApplicableReason)))
    throw new Error('EXACT_REAL_DEVELOPMENT_ACCEPTANCE_REQUIRED');
  return evidence;
}

export function validateMigrationReview(review,manifest) {
  if (review?.schemaFingerprint!==manifest.schemaFingerprint || !validPerson(review.reviewedBy)
    || !validPerson(review.changeRef) || !['additive','destructive'].includes(review.classification)
    || review.recoveryStrategy!=='stop-and-approved-restore'
    || (review.classification==='destructive'&&(!validPerson(review.destructiveApprovalRef)||review.maintenanceWindowApproved!==true)))
    throw new Error('EXACT_MIGRATION_REVIEW_REQUIRED');
  return review;
}

export function validateProductionApproval(approval) {
  if (approval?.environment!=='production' || approval.operation!=='deploy-production'
    || approval.verifyDevelopment!==false || approval.verifyEnterpriseUat!==true
    || !/^[a-f0-9]{64}$/.test(approval.configurationSha256??'')
    || !/^[a-f0-9]{64}$/.test(approval.developmentAcceptanceSha256??''))
    throw new Error('EXACT_PRODUCTION_DEPLOYMENT_APPROVAL_REQUIRED');
}

export async function verifyProductionGate(approval,manifest,paths,now=Date.now(),config) {
  validateProductionApproval(approval);
  validateMigrationReview(approval.migrationReview,manifest);
  const text=await readRootPrivate(join(paths.acceptance,`${approval.sha}.json`),128*1024);
  if (hash(text)!==approval.developmentAcceptanceSha256) throw new Error('DEVELOPMENT_ACCEPTANCE_DIGEST_MISMATCH');
  const acceptance=validateDevelopmentAcceptance(JSON.parse(text),{...approval,images:manifest.images},now);
  if (config) {
    const fingerprints=credentialFingerprints(config);
    for (const [name,value] of Object.entries(fingerprints)) {
      if (acceptance.credentialFingerprints[name]===value) throw new Error('PRODUCTION_CREDENTIALS_MUST_DIFFER_FROM_DEVELOPMENT');
      if (name==='attachmentSigning'&&!acceptance.credentialFingerprints[name])
        throw new Error('DEVELOPMENT_SIGNING_KEY_FINGERPRINT_REQUIRED');
    }
  }
  return {sha256:hash(text),acceptedBy:acceptance.acceptedBy,completedAt:acceptance.completedAt,
    acceptanceRef:acceptance.acceptanceRef,migrationReview:approval.migrationReview};
}
