import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkSlaBatch } from './sla-batch.js';

test('SLA revisits a locked ticket after checking peers, without replaying successful checks', async () => {
  const order: string[] = [];
  let busy = true;
  const result = await checkSlaBatch(['locked', 'ready'], async id => {
    order.push(id);
    return id !== 'locked' || !busy;
  }, async () => { busy = false; });
  assert.deepEqual(order, ['locked', 'ready', 'locked']);
  assert.deepEqual(result, { candidates: 2, checked: 2, skipped: 0 });
});

test('persistent locks are bounded and database failures propagate', async () => {
  const pauses: number[] = [];
  const result = await checkSlaBatch(['locked'], async () => false, async ms => { pauses.push(ms); });
  assert.deepEqual(pauses, [250, 1000]);
  assert.equal(result.skipped, 1);
  await assert.rejects(checkSlaBatch(['broken'], async () => { throw new Error('db failed'); }), /db failed/);
});
