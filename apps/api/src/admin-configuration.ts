import { ConflictException } from '@nestjs/common';
import type { PoolClient } from 'pg';

const tables = { priority: 'priority_policy_versions', calendar: 'sla_calendars', operations: 'operations_versions' } as const;
const allowedFields = new Set(['id', 'expectedVersion', 'config', 'reason', 'contentClass']);
type Change = { id: string; expectedVersion: number; config: unknown; reason: string };

export function isAdminConfigurationChange(body: unknown): body is Change {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
  const input = body as Record<string, unknown>;
  return Object.keys(input).every(key => allowedFields.has(key))
    && typeof input.id === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(input.id)
    && typeof input.expectedVersion === 'number' && Number.isInteger(input.expectedVersion) && input.expectedVersion > 0
    && typeof input.reason === 'string' && !!input.reason.trim() && input.reason.length <= 500;
}

// The caller holds the same authorization and configuration locks as legacy review.
export async function applyAdminConfiguration<T>(
  client: PoolClient, module: keyof typeof tables, actor: string, input: Change & { config: T },
  validate?: (config: T, previous: T) => Promise<void>,
) {
  const table = tables[module], json = JSON.stringify(input.config), reason = input.reason.trim();
  const { rows: [prior] } = await client.query(`SELECT a.module,a.actor_id,a.previous_version,a.applied_version,a.reason,
    v.config=$2::jsonb AS same FROM admin_configuration_changes a
    LEFT JOIN ${table} v ON a.module=$3 AND v.version=a.applied_version WHERE a.id=$1`, [input.id, json, module]);
  if (prior) {
    if (prior.module !== module || prior.actor_id !== actor || prior.previous_version !== input.expectedVersion || prior.reason !== reason || !prior.same)
      throw new ConflictException({ code: 'IDEMPOTENCY_KEY_REUSED' });
    return { id: input.id, version: prior.applied_version };
  }
  const { rows: [current] } = await client.query<{version: number; config: T}>(`SELECT version,config FROM ${table} ORDER BY version DESC LIMIT 1`);
  if (current.version !== input.expectedVersion) throw new ConflictException({ code: 'VERSION_CONFLICT' });
  await validate?.(input.config, current.config);
  const version = current.version + 1;
  const inserted = await client.query(`INSERT INTO admin_configuration_changes(id,module,actor_id,previous_version,applied_version,reason)
    VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT (id) DO NOTHING`, [input.id, module, actor, current.version, version, reason]);
  if (!inserted.rowCount) throw new ConflictException({ code: 'IDEMPOTENCY_KEY_REUSED' });
  const approved = module !== 'operations';
  await client.query(`INSERT INTO ${table}(version,config,created_by${approved ? ',approved' : ''})
    VALUES($1,$2,$3${approved ? ',true' : ''})`, [version, json, actor]);
  return { id: input.id, version };
}
