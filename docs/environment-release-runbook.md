# Environment-Aware Release Preparation

Status: implementation preparation, not evidence of an installed production pipeline.
The server services, profiles, credentials, DNS, GitHub protections and real-person
acceptance must be installed and verified separately. No credentials belong in Git.

## 1. Release Model

```text
Developer workstation: edit / review / commit / push
  -> pull-request CI: disposable synthetic tests, including destructive cases
  -> reviewed main commit: Application CI builds five images and one release bundle
  -> completed successful main CI: verify exact source and artifact
  -> approved development deployment: same bundle, immutable image digests
  -> pilot real-person UAT and >= 30-minute stability evidence
  -> separately approved production deployment: promote that exact accepted artifact
  -> read-only production readiness + separately controlled human smoke acceptance
```

Never rebuild for production, deploy `latest`, infer approval from the latest green
run, or treat `enterprise-uat-readiness` as real-person business acceptance.
Application CI must finish before the source verifier accepts it. Do not add a
deployment job inside that same workflow that waits for its own completion.

The repository is public. Do not put a general-purpose self-hosted runner, arbitrary
checkout execution or PR jobs on either application server. The prepared model is
an outbound artifact pull by fixed root-owned tools, after a root-owned approval is
installed. The queue consumes approvals locally; **a GitHub-to-server approval
transport is not implemented by these changes**. Until a separately reviewed
ingestion mechanism exists, an authorized operator installs approvals. GitHub
Deployments result reporting is not a GitHub Environment approval gate.

## 2. Environment Identity and Isolation

| Setting | Development validation | Production |
| --- | --- | --- |
| Environment | `development` | `production` |
| Compose project | `itsm-dev` | `itsm-prod` |
| Root | `/opt/itsm` | `/opt/itsm-prod` |
| Private runtime file | `shared/development.env` | `shared/production.env` |
| Profile | `/etc/itsm/environments/development.json` | `/etc/itsm/environments/production.json` |
| Source identity | `/etc/itsm/development/github-actions-read.token` | `/etc/itsm/production/github-actions-read.token` |
| Notification mode | off, or explicit pilot IDs | off, or approved live |

Under each root, use separate `tools/release`, `releases`, and these `shared/`
directories: `release-approvals`, `deployment-approvals`, `deployment-executions`,
`release-state`, `development-acceptance`. Files containing configuration, tokens,
approvals, evidence and receipts are root-owned `0600`; private directories are
root-owned `0700`. All ancestors must be root-owned, not group/world writable,
without symlinks. Tools must be installed from reviewed, verified code, not copied
from an untrusted archive. `/usr/bin/node` and `/usr/bin/docker` must be trusted
root-owned regular files; resolve packaging/symlink differences during bootstrap.

Profiles bind the environment to an actual non-loopback host IP and two distinct
HTTPS origins. A wrong host/project/domain stops deployment. The Compose invocation
uses the explicit project; validation rejects external/shared volumes, bind mounts,
host networking and privileged containers. DB, Redis and attachment named volumes
are project-prefixed. DB/Redis have no published host ports; web binds loopback
behind the host HTTPS proxy. Logical DB names may both be `itsm`: the servers,
containers, volumes and credentials are distinct.

Use different DB/Redis passwords and DingTalk AppKey/AppSecret per environment;
the corporate tenant may be the same. Use separate attachment signing keys if
enabled. The production gate compares credential fingerprints against development
evidence and refuses reuse. Fingerprints are private evidence too, not public
artifacts. Configure separate DingTalk callback URLs, visibility, OA templates and
storage access. Do not copy sessions, pending notifications or test tickets to
production. Validate current application support before enabling optional features.

Both managed environments run `NODE_ENV=production`, secure cookies, real auth and
no development seeds. This is distinct from disposable synthetic CI, which retains
its isolated legacy defaults. Old invocations remain available for compatibility;
**all new managed deployments must explicitly pass `--environment`**. Old bundles
without `environmentReleaseVersion: 1` cannot enter the new managed path.

## 3. Bootstrap Checklist

1. Review/merge this code and require Application CI, including Linux root/Docker
   integration tests. Package one main SHA; record run ID, run attempt, artifact ID,
   artifact digest and size, schema fingerprint, all five image digests.
2. Prepare distinct HTTPS domains, certificates, DNS, firewall, time sync, Docker
   Compose, Node and Python on each host. Approve the first-install change.
3. Create the private directory tree above and install the fixed tools. Install all
   six new modules plus `promote-release.mjs`, `stage-release.mjs`,
   `verify-release-source.mjs`, `release.mjs`, `extract-release.py`.
4. Fill `infra/environments/{environment}.profile.example.json` and
   `{environment}.env.example` privately. Example addresses are documentation-only;
   `replace-*`, zero IDs and `pending` are deliberately non-executable examples.
5. Complete optional settings from `infra/compose/.env.example`. Configure a separate
   test DingTalk application and reviewed pilot user IDs. Keep notifications off
   until the intended recipients, URL and application scope are confirmed.
6. Install a narrowly scoped source token (repository Contents/Actions read only)
   and GHCR pull credentials for root. Never give source verification a write token.
7. Preserve old release state/approvals/tools before adapting the existing dev host.
   Do not delete volumes, force-adopt unknown DBs or overwrite historical evidence.
   The first managed deployment must name the actual `expectedCurrentSha`.
8. Do not enable the queue timers until a foreground approved deployment, failure
   exercise and recovery have passed. Templates are supplied, not installed.

## 4. Exact Approval and Execution

Each deployment uses a new random 32-hex `requestId`. Two root-approved files are
needed under the selected environment root:

- `shared/release-approvals/<SHA>.json`: source promotion approval.
- `shared/deployment-approvals/<requestId>.json`: deployment approval.

Both bind `version: 1`, repository `gomi95932/ITSM`, ref `refs/heads/main`, full SHA,
numeric run ID/attempt, artifact ID/size, `sha256:` artifact digest, `environment`,
`approvedBy`, `approvalRef`, `approvedAt`, `expiresAt` (maximum 24 hours). Populate
source fields from the source verifier, never guessed values. The promotion record
must match the source approval exactly.

For real development, deployment approval additionally sets:

```json
{
  "operation": "deploy-enterprise-uat",
  "environment": "development",
  "verifyDevelopment": false,
  "verifyEnterpriseUat": true,
  "configurationSha256": "EXACT_PRIVATE_ENV_FILE_SHA256",
  "expectedCurrentSha": "EXACT_CURRENT_SHA_OR_NULL_ON_FRESH_INSTALL",
  "requestId": "NEW_32_HEX_ID"
}
```

Merge these additional fields into the complete source approval. A first production
install uses JSON `null`, not the string `"null"`, for `expectedCurrentSha`.
`infra/environments/production-approval.example.json` gives the complete production
shape. Its migration review must bind the exact manifest schema fingerprint. Review
SQL manually; classification is an accountable reviewer declaration, not an SQL
parser that guarantees a migration is safe. Destructive changes also require
`destructiveApprovalRef` and `maintenanceWindowApproved: true`.

Example entry points, **only after private approvals and trusted tools exist**:

```bash
sudo /usr/bin/node /opt/itsm/tools/release/promote-release.mjs FULL_SHA RUN_ID --environment development
sudo /usr/bin/node /opt/itsm/tools/release/execute-approved-deployment.mjs REQUEST_ID --environment development
sudo /usr/bin/node /opt/itsm-prod/tools/release/promote-release.mjs FULL_SHA RUN_ID --environment production
sudo /usr/bin/node /opt/itsm-prod/tools/release/execute-approved-deployment.mjs REQUEST_ID --environment production
```

For production, install the exact private development acceptance file as
`/opt/itsm-prod/shared/development-acceptance/<SHA>.json`, verify its hash through an
authenticated handoff, and bind that hash in `developmentAcceptanceSha256`.
Production checks full SHA, run/attempt, artifact ID/digest, five image digests,
fresh real tests, migration review, target configuration hash and current baseline.
Evidence older than seven days must be revalidated, not given a fresh timestamp.

## 5. Backup, Migration, Failure and Retry

Execution locks the environment, records and consumes the approval before changing
services, pulls pinned images, stops application writers, makes a backup and verifies
its checksum/inventory. Before SQL migrations it restores that dump into a separate
temporary database **inside the same DB container**, checks every public table's row
count/data fingerprint, checks attachment recovery when enabled, then removes the
temporary database. A failed check stops the release before migration. This costs
temporary storage and I/O; allocate headroom and an approved maintenance window.
This is not a separate-host disaster recovery exercise.

The migration ledger uses checksums, a transaction and advisory lock. Retrying a
reviewed new request does not rerun an already recorded migration. A failed or
ambiguous attempt is never retried automatically. Inspect its receipt, actual
containers, DB ledger, configuration and current state; obtain a **new** request and
approval with the actual baseline. Do not edit or delete consumed approvals/receipts.
Custom nontransactional migration operations need separate engineering review.

The executor additionally verifies the pre-migration recovery proof, readiness,
runtime images, and a fresh postdeployment backup/restore check. Receipts are in
`shared/deployment-executions/<requestId>.json`; state and failure phases are under
`shared/release-state`. A failure after stopping services can leave an outage:
record the actual service state and follow the approved recovery plan.

**Production `rollback` is deliberately refused by this preparation.** Application
image rollback is not database rollback. After a DB change, prefer a reviewed
forward fix; reverting to older application images requires explicit schema
compatibility review. Destructive migrations require a separately approved stop,
offline restore/data-reconciliation plan and accepted data-loss boundary. Never
automatically restore a predeployment dump over postdeployment user writes.

Changing PostgreSQL major version, Redis compatibility, volumes or storage backend
is outside routine application release. The present script starts target data
service images before the pre-migration restore check. Review those upgrades
separately; the SQL review gate does not validate data-service binary compatibility.

Arrange encrypted off-host backups, retention, access controls and a full-machine
restore exercise separately. The local backup/temporary DB proof is necessary but
does not implement scheduled off-site backup or guarantee RPO/RTO.

## 6. Real Acceptance vs Automated Readiness

On development, set profile policy to `pilot`, enable live notifications and set
only approved DingTalk user IDs. Deploy with the new configuration hash. Execute
real sign-in, real message delivery, submit/routing, engineer processing, requester
confirmation/closure, primary timeout/refusal to backup and both-fail escalation.
Run >= 30-minute stability verification. OA must pass when enabled; otherwise
record an explicit `not-applicable` reason. Use marked test tickets and preserve
their history; do not mass delete them to manufacture a clean test result.

Fill `development-acceptance.input.example.json` with actual results and evidence
references, then install as root `0600` at:
`/opt/itsm/shared/development-acceptance/<requestId>.input.json`.

```bash
sudo /usr/bin/node /opt/itsm/tools/release/record-development-acceptance.mjs REQUEST_ID
```

This records an authorized human attestation, not an automated proof of a human
action. It checks deployed provenance, private config, live container image IDs and
health, timing, all required checks and stable baseline while holding the operation
lock. The output `<SHA>.json` is immutable. Refreshing same-SHA evidence requires
an explicit archival/reconciliation operation retaining the previous evidence and
its hash; it is not overwritten automatically.

Production automation is read-only readiness/auth checks. The subsequent human
smoke test uses designated accounts, marked tickets and approved notification
recipients; no load/destructive tests against production. A successful deployment
still records production `userAcceptance: pending` until separate human evidence
is signed off. Production human acceptance writeback is not automated here.

## 7. Queue and Results

`drain-deployment-queue.mjs development|production` only consumes installed private
approvals, promotes if necessary and calls the fixed executor. Queue/operation locks
serialize deployments. Intent is recorded before execution. Failed or interrupted
attempts block the queue with `queue-blocked.json`; systemd does not retry deployment.
To recover, inspect state, archive a signed recovery acknowledgement and the blocked
marker, reconcile any stale locks/intents, and install a new approval. Never remove
a live lock or erase failed history. The files are not a GitHub approval inbox.

The supplied systemd service/timer templates poll once per minute after activation.
They do not clone code, accept arbitrary commands, expose a public webhook, or
install themselves. A journal collector should alert on failed services/blocked
queues. Monitor both deployment and reporting health.

Local redacted result:

```bash
sudo /usr/bin/node /opt/itsm-prod/tools/release/deployment-report.mjs production REQUEST_ID
```

Optional GitHub Deployments reporting uses **another** private token at
`/etc/itsm/<environment>/github-deployments-write.token`, scoped only to this repo's
Deployments write capability. Add `--publish` to the command; add `--report` to the
queue command only after this identity is provisioned. It sends whitelisted status
metadata, not credentials, employee names or ticket contents. A source-read token
cannot publish. If Deployment creation has an ambiguous network outcome, intent
prevents a duplicate creation; reconcile the deployment ID before another report.
Reporting failure does not rerun the deployment. Errors before a deployment receipt
exists remain local queue/journal evidence and are not automatically reported.

## 8. Activation Gates Still Required

- CI green on the new main SHA, including packaged rehearsal and root integration.
- Distinct real domains/callbacks, both profiles/private configs, production host
  bootstrap, separate apps/credentials, documented data initialization.
- Reviewed root tool installation and existing-dev adaptation; queue failure and
  crash recovery rehearsal; no generic self-hosted runner.
- GitHub branch protections, development/production Environment review policy and
  a reviewed approval handoff. These are repository settings, not enabled by files.
- Pilot real-person UAT on the exact candidate, evidence import, production approval.
- Off-site backup/recovery drill and production human smoke sign-off.
- Optional artifact attestations/signature verification: **not implemented**. Current
  source verification binds successful main CI, artifact identity and SHA256; a
  future attestation gate must verify expected repository/workflow identity as well.
- Release artifacts currently have finite CI retention. Archive approved bundles,
  digests and evidence under a separately reviewed retention policy. The current
  online verifier still needs an available source artifact; an archive fallback
  verifier is not implemented, so don't promise promotion after artifact expiry.
