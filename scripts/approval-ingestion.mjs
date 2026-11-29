import { readFile, writeFile, rename } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { environmentPaths, loadEnvironmentProfile, requireRootOwnedPath } from './release-environment.mjs';
import { validateDeploymentApproval } from './execute-approved-deployment.mjs';

const REPO = 'gomi95932/ITSM';
const TAG_PREFIX = 'itsm-production-approval-';
const ASSET_NAME = 'approval.json';

async function ghJson(path, token) {
  const res = await fetch(`https://api.github.com${path}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'itsm-approval-ingestion',
      'X-GitHub-Api-Version': '2022-11-28',
    },
  });
  if (!res.ok) throw new Error('GITHUB_API_FAILED');
  return res.json();
}

async function readToken(paths) {
  const token = (await readFile(paths.token, 'utf8')).trim();
  if (!/^[A-Za-z0-9_]{20,}$/.test(token)) throw new Error('SOURCE_TOKEN_INVALID');
  return token;
}

async function ingestedIndex(paths) {
  const file = join(paths.state, 'ingested-approvals.json');
  try { return JSON.parse(await readFile(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return {}; throw error; }
}

async function saveIndex(paths, index) {
  const file = join(paths.state, 'ingested-approvals.json');
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(index, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
  await rename(tmp, file);
}

async function verifyWorkflowRun(token, approval) {
  const run = await ghJson(`/repos/${REPO}/actions/runs/${approval.runId}`, token);
  if (run.head_sha !== approval.sha || run.status !== 'completed' || run.conclusion !== 'success')
    throw new Error('APPROVAL_WORKFLOW_RUN_NOT_VERIFIED');
  return { runId: run.id, attempt: run.run_attempt, headSha: run.head_sha };
}

async function ingestApproval(paths, token, release) {
  const asset = (release.assets ?? []).find(a => a.name === ASSET_NAME);
  if (!asset) throw new Error('APPROVAL_ASSET_MISSING');
  const res = await fetch(asset.browser_download_url, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/octet-stream', 'User-Agent': 'itsm-approval-ingestion' },
  });
  if (!res.ok) throw new Error('APPROVAL_ASSET_DOWNLOAD_FAILED');
  const approval = JSON.parse(await res.text());
  if (approval.repository !== REPO || approval.environment !== 'production')
    throw new Error('APPROVAL_REPOSITORY_OR_ENVIRONMENT_MISMATCH');
  const requestId = release.tag_name.slice(TAG_PREFIX.length);
  if (!/^[a-f0-9]{32}$/.test(requestId) || approval.requestId !== requestId)
    throw new Error('APPROVAL_REQUEST_ID_MISMATCH');
  validateDeploymentApproval(approval, requestId, Date.now());
  await verifyWorkflowRun(token, approval);

  const releaseApproval = join(paths.promotionApprovals, `${approval.sha}.json`);
  const deploymentApproval = join(paths.approvals, `${requestId}.json`);
  await writeFile(releaseApproval, `${JSON.stringify(approval, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
  await writeFile(deploymentApproval, `${JSON.stringify(approval, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
  return {
    requestId,
    sha: approval.sha,
    tag: release.tag_name,
    approvedBy: approval.approvedBy,
    installedAt: new Date().toISOString(),
  };
}

export async function ingestApprovals(environment) {
  if (process.getuid?.() !== 0 || process.geteuid?.() !== 0) throw new Error('ROOT_DEPLOYMENT_REQUIRED');
  const paths = environmentPaths(environment);
  await loadEnvironmentProfile(environment);
  for (const directory of [paths.promotionApprovals, paths.approvals, paths.state, paths.tools])
    await requireRootOwnedPath(directory, { directory: true, privateFile: true });
  const token = await readToken(paths);
  const releases = await ghJson(`/repos/${REPO}/releases?per_page=30`, token);
  const index = await ingestedIndex(paths);
  const installed = [];
  for (const release of releases) {
    if (!release.tag_name?.startsWith(TAG_PREFIX)) continue;
    const requestId = release.tag_name.slice(TAG_PREFIX.length);
    if (index[requestId]) continue;
    try {
      const result = await ingestApproval(paths, token, release);
      installed.push(result);
      index[requestId] = result;
    } catch (error) {
      const safe = /^[A-Z_]+$/.test(error?.message ?? '') ? error.message : 'APPROVAL_INGESTION_FAILED';
      index[requestId] = { requestId, tag: release.tag_name, rejected: true, error: safe, at: new Date().toISOString() };
      console.error(`APPROVAL_REJECTED: ${safe}`);
    }
  }
  await saveIndex(paths, index);
  return installed;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [environment] = process.argv.slice(2);
  if (!['development', 'production'].includes(environment)) throw new Error('EXPLICIT_RELEASE_ENVIRONMENT_REQUIRED');
  if (dirname(fileURLToPath(import.meta.url)) !== environmentPaths(environment).tools)
    throw new Error('INSTALLED_FIXED_DEPLOYMENT_ENTRY_REQUIRED');
  ingestApprovals(environment).then(value => console.log(JSON.stringify(value))).catch(error => {
    console.error(/^[A-Z_]+$/.test(error?.message ?? '') ? error.message : 'APPROVAL_INGESTION_FAILED');
    process.exitCode = 1;
  });
}
