import { setTimeout as delay } from 'node:timers/promises';

// Ownership and SLA can start on the same tick. Retry skipped rows only after
// releasing their transactions and giving the rest of the batch a turn.
export async function checkSlaBatch(
  ids: string[],
  check: (id: string) => Promise<boolean>,
  wait: (ms: number) => Promise<void> = delay,
) {
  let pending = ids;
  for (const pause of [0, 250, 1000]) {
    if (!pending.length) break;
    if (pause) await wait(pause);
    const skipped: string[] = [];
    for (const id of pending) {
      if (!await check(id)) skipped.push(id);
    }
    pending = skipped;
  }
  return { candidates: ids.length, checked: ids.length - pending.length, skipped: pending.length };
}
