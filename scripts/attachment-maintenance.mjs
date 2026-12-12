import { constants } from 'node:fs';
import { lstat, open, readdir, realpath, mkdir, unlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';

const tables = ['attachments', 'suggestion_attachments'];
const keyPattern = /^[a-f0-9-]{36}(?:\.suggestion)?\.blob$/;
const hash = value => createHash('sha256').update(value).digest('hex');
const metadata = row => ({ table:row.table, id:row.id, key:row.object_key,
  sha256:row.sha256, size:row.size, status:row.scan_status });

async function directory(path) {
  const stat = await lstat(path);
  if (!stat.isDirectory() || stat.isSymbolicLink() || (stat.mode & 0o077) || await realpath(path) !== path)
    throw new Error('PRIVATE_DIRECTORY_REQUIRED');
}

async function readObject(root, key) {
  if (!keyPattern.test(key)) throw new Error('INVALID_OBJECT_KEY');
  let file;
  try { file = await open(join(root, key), constants.O_RDONLY | constants.O_NOFOLLOW); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.nlink !== 1 || (stat.mode & 0o777) !== 0o400 || stat.size > 20971520)
      throw new Error('INVALID_ATTACHMENT_OBJECT');
    const bytes = await file.readFile();
    return { bytes, size:bytes.length, sha256:hash(bytes) };
  } finally { await file.close(); }
}

async function save(path, bytes) {
  const file = await open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try { await file.writeFile(bytes); await file.chmod(0o400); await file.sync(); }
  finally { await file.close(); }
}

async function syncDirectory(path) {
  const handle = await open(path,constants.O_RDONLY | constants.O_DIRECTORY);
  try { await handle.sync(); } finally { await handle.close(); }
}

export async function inventoryAttachments(db, root, retentionDays, now = new Date()) {
  if (!Number.isInteger(retentionDays) || retentionDays < 1) throw new Error('RETENTION_DAYS_REQUIRED');
  await directory(root);
  const cutoff = new Date(now.getTime() - retentionDays * 86400000).toISOString();
  const groups = {}, candidates = [], anomalies = [], referenced = new Set();
  for (const table of tables) {
    let after = '00000000-0000-0000-0000-000000000000';
    while (true) {
      const rows = (await db.query(`SELECT id,object_key,sha256,size,scan_status,created_at,expires_at
        FROM ${table} WHERE id>$1 ORDER BY id LIMIT 500`, [after])).rows;
      if (!rows.length) break;
      for (const row of rows) {
        after = row.id;
        const expected = `${row.id}${table === 'suggestion_attachments' ? '.suggestion' : ''}.blob`;
        if (row.object_key !== expected) throw new Error('INVALID_ATTACHMENT_REFERENCE');
        referenced.add(row.object_key);
        const file = await readObject(root, row.object_key);
        const expired = row.scan_status === 'PENDING' && new Date(row.expires_at) <= now;
        const groupKey = `${table}/${expired ? 'EXPIRED_PENDING' : row.scan_status}`;
        const group = groups[groupKey] ??= { rows:0, reservedBytes:0, files:0, diskBytes:0, oldestAt:row.created_at };
        group.rows++; group.reservedBytes += row.size;
        if (new Date(row.created_at) < new Date(group.oldestAt)) group.oldestAt = row.created_at;
        if (file) { group.files++; group.diskBytes += file.size; }
        if (file && (file.size !== row.size || file.sha256 !== row.sha256)) {
          anomalies.push({ ...metadata({...row,table}), reason:'CONTENT_MISMATCH' }); continue;
        }
        if (!file && ['CLEAN', 'QUARANTINED', 'SCANNING'].includes(row.scan_status))
          anomalies.push({ ...metadata({...row,table}), reason:'MISSING_OBJECT' });
        if (row.scan_status === 'FAILED' && new Date(row.created_at) < new Date(cutoff))
          candidates.push({ ...metadata({...row,table}), present:!!file });
      }
    }
  }
  for (const key of await readdir(root)) if (!referenced.has(key)) anomalies.push({key,reason:'UNREFERENCED_OBJECT'});
  return { format:'itsm-attachment-maintenance-v1', root, generatedAt:now.toISOString(), retentionDays, cutoff,
    groups, candidates, anomalies, reclaimableBytes:candidates.reduce((total,row)=>total+(row.present?row.size:0),0) };
}

function validatePlan(plan, root) {
  if (plan.format !== 'itsm-attachment-maintenance-v1' || plan.root !== root || !Array.isArray(plan.candidates) ||
      !Number.isInteger(plan.retentionDays) || plan.retentionDays < 1 || !Number.isFinite(Date.parse(plan.cutoff)) ||
      Date.parse(plan.cutoff) > Date.now() - plan.retentionDays * 86400000)
    throw new Error('INVALID_MAINTENANCE_PLAN');
  const seen = new Set();
  for (const row of plan.candidates) {
    const expected = `${row.id}${row.table === 'suggestion_attachments' ? '.suggestion' : ''}.blob`;
    if (!tables.includes(row.table) || row.status !== 'FAILED' || !keyPattern.test(row.key) || row.key !== expected ||
        typeof row.present !== 'boolean' || seen.has(row.key) || !/^[a-f0-9]{64}$/.test(row.sha256) || !Number.isInteger(row.size) || row.size < 1 || row.size > 20971520)
      throw new Error('INVALID_MAINTENANCE_CANDIDATE');
    seen.add(row.key);
  }
}

export async function applyAttachmentPlan(db, root, plan, backup, maxFiles, maxBytes, operation = 'apply') {
  validatePlan(plan,root); await directory(root);
  if (!['apply','restore'].includes(operation) || !Number.isInteger(maxFiles) || maxFiles < 1 ||
      !Number.isSafeInteger(maxBytes) || maxBytes < 1 || plan.candidates.length > maxFiles ||
      plan.candidates.reduce((total,row)=>total+row.size,0) > maxBytes) throw new Error('MAINTENANCE_BATCH_LIMIT');
  backup = resolve(backup);
  if (backup === root || backup.startsWith(`${root}/`)) throw new Error('SEPARATE_BACKUP_DIRECTORY_REQUIRED');
  if (operation === 'apply') await mkdir(backup,{recursive:true,mode:0o700});
  await directory(backup);
  const manifest = Buffer.from(JSON.stringify(plan));
  const manifestPath = join(backup,'plan.json');
  try { if (operation === 'apply') await save(manifestPath,manifest); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const handle = await open(manifestPath,constants.O_RDONLY | constants.O_NOFOLLOW);
  try { if (!(await handle.readFile()).equals(manifest)) throw new Error('BACKUP_PLAN_MISMATCH'); }
  finally { await handle.close(); }
  const journal = await open(join(backup,'journal.jsonl'),constants.O_WRONLY|constants.O_APPEND|constants.O_CREAT|constants.O_NOFOLLOW,0o600);
  const results = [];
  try {
    const stat = await journal.stat();
    if (!stat.isFile() || stat.nlink !== 1 || (stat.mode & 0o077)) throw new Error('INVALID_MAINTENANCE_JOURNAL');
    await syncDirectory(backup);
    for (const candidate of plan.candidates) {
      const client = await db.connect();
      try {
        await client.query('BEGIN');
        const row = (await client.query(`SELECT * FROM ${candidate.table} WHERE id=$1 FOR UPDATE`,[candidate.id])).rows[0];
        if (!row || row.scan_status !== 'FAILED' || row.object_key !== candidate.key || row.sha256 !== candidate.sha256 ||
            row.size !== candidate.size || new Date(row.created_at) >= new Date(plan.cutoff)) throw new Error('CANDIDATE_CHANGED');
        const file = await readObject(root,candidate.key);
        if (file && !candidate.present) throw new Error('CANDIDATE_CHANGED');
        if (operation === 'restore' && file && (file.sha256 !== candidate.sha256 || file.size !== candidate.size))
          throw new Error('RESTORE_TARGET_MISMATCH');
        if (file && (file.sha256 !== candidate.sha256 || file.size !== candidate.size)) throw new Error('CANDIDATE_CONTENT_CHANGED');
        let result = 'already-absent';
        if (operation === 'apply' && file) {
          try { await save(join(backup,candidate.key),file.bytes); }
          catch (error) { if (error.code !== 'EEXIST') throw error; }
          const copy = await readObject(backup,candidate.key);
          if (!copy || copy.sha256 !== file.sha256 || copy.size !== file.size) throw new Error('BACKUP_VERIFY_FAILED');
          await syncDirectory(backup);
          await journal.write(`${JSON.stringify({key:candidate.key,action:'prepared',at:new Date().toISOString()})}\n`); await journal.sync();
          await unlink(join(root,candidate.key)); await syncDirectory(root); result = 'removed';
        }
        if (!file && candidate.present) {
          const copy = await readObject(backup,candidate.key);
          if (!copy || copy.sha256 !== candidate.sha256 || copy.size !== candidate.size)
            throw new Error('RESTORE_BACKUP_MISSING');
          if (operation === 'restore') {
            await save(join(root,candidate.key),copy.bytes); await syncDirectory(root);
            if ((await readObject(root,candidate.key))?.sha256 !== candidate.sha256) throw new Error('RESTORE_VERIFY_FAILED');
            result = 'restored';
          }
        }
        if (operation === 'restore' && file) result = 'already-restored';
        await journal.write(`${JSON.stringify({key:candidate.key,action:result,at:new Date().toISOString()})}\n`); await journal.sync();
        await client.query('COMMIT'); results.push({key:candidate.key,result});
      } catch (error) { await client.query('ROLLBACK'); throw error; }
      finally { client.release(); }
    }
  } finally { await journal.close(); }
  return {status:'passed',operation,results,backup};
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [operation='inventory', planPath, backup, maxFiles, maxBytes] = process.argv.slice(2);
  const root = '/var/lib/itsm/attachments';
  const db = new Pool({host:process.env.DB_HOST,port:Number(process.env.DB_PORT??5432),database:process.env.DB_NAME,
    user:process.env.DB_USER,password:process.env.DB_PASSWORD,connectionTimeoutMillis:5000,statement_timeout:30000});
  try {
    let result;
    if (operation === 'inventory') result = await inventoryAttachments(db,root,Number(process.env.ATTACHMENT_RETENTION_DAYS));
    else {
      if (!planPath || !backup) throw new Error('PLAN_AND_BACKUP_REQUIRED');
      const file = await open(planPath,constants.O_RDONLY|constants.O_NOFOLLOW);
      let plan; try { plan = JSON.parse(await file.readFile('utf8')); } finally { await file.close(); }
      result = await applyAttachmentPlan(db,root,plan,backup,Number(maxFiles),Number(maxBytes),operation);
    }
    console.log(JSON.stringify(result));
  } finally { await db.end(); }
}
