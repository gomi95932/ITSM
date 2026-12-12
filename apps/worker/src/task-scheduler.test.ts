import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TaskScheduler } from './task-scheduler.js';

const flush=()=>new Promise<void>(resolve=>setImmediate(resolve));

test('slow notification batches leave dispatch, SLA and heartbeat advancing without duplicate runs',async()=>{
  let now=1000,notifications=0,dispatch=0,sla=0;
  let release!:()=>void;
  const scheduler=new TaskScheduler(()=>now);
  scheduler.add({name:'notifications',intervalMs:2000,run:async()=>{notifications++;await new Promise<void>(resolve=>{release=resolve;});}});
  scheduler.add({name:'dispatch',intervalMs:2000,run:async()=>{dispatch++;}});
  scheduler.add({name:'sla',intervalMs:30000,run:async()=>{sla++;}});
  for(let index=0;index<=50;index++) {
    now=1000+index*2000;scheduler.tick();await flush();
    const heartbeat=scheduler.heartbeat(['dispatch','sla']);
    assert.ok(heartbeat!==undefined && now-heartbeat<30000);
  }
  assert.equal(notifications,1);assert.equal(dispatch,51);assert.equal(sla,4);
  assert.equal(scheduler.snapshot().notifications.running,true);
  release();await scheduler.stop();
  assert.equal(scheduler.snapshot().notifications.running,false);
});

test('failed tasks do not suppress peers and only genuine success advances heartbeat',async()=>{
  let now=1000,fail=true,other=0;
  const errors:string[]=[],scheduler=new TaskScheduler(()=>now,name=>errors.push(name));
  scheduler.add({name:'critical',intervalMs:2000,run:async()=>{if(fail)throw new Error('private payload');}});
  scheduler.add({name:'other',intervalMs:2000,run:async()=>{other++;}});
  scheduler.tick();await flush();
  assert.equal(other,1);assert.equal(scheduler.heartbeat(['critical']),undefined);
  assert.equal(scheduler.snapshot().critical.consecutiveFailures,1);
  now=3000;scheduler.tick();await flush();
  assert.equal(other,2);assert.equal(scheduler.snapshot().critical.consecutiveFailures,2);
  assert.deepEqual(errors,['critical','critical']);
  assert.equal(JSON.stringify(scheduler.snapshot()).includes('private payload'),false);
  fail=false;now=5000;scheduler.tick();await flush();
  assert.equal(scheduler.snapshot().critical.consecutiveFailures,0);
  assert.equal(scheduler.heartbeat(['critical','other']),5000);
  await scheduler.stop();
});

test('cadence follows elapsed time and shutdown drains in-flight work before returning',async()=>{
  let now=1000,runs=0,release!:()=>void;
  const scheduler=new TaskScheduler(()=>now);
  scheduler.add({name:'work',intervalMs:30000,run:async()=>{runs++;await new Promise<void>(resolve=>{release=resolve;});}});
  scheduler.tick();await flush();
  now=110000;scheduler.tick();assert.equal(runs,1);
  let drained=false;const stopped=scheduler.stop().then(()=>{drained=true;});
  await flush();assert.equal(drained,false);
  release();await stopped;
  now=200000;scheduler.tick();await flush();assert.equal(runs,1);
  assert.equal(scheduler.snapshot().work.lastDurationMs,109000);
});
