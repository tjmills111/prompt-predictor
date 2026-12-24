import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from './store.mjs';
import { RecoveryGate, IncompatibleCapture, isTemporary } from './recovery.mjs';

test('slow wake delivery setup respects policy, epoch changes and ordinary retry bounds',async()=>{
  let now=0,calls=0;const g=new RecoveryGate(()=>now),wait=async ms=>{now+=ms;};
  const missing=async()=>{calls++;return {state:'missing_loader'};};
  await g.attachDelivery(missing,()=>true,wait);assert.equal(calls,3);
  now+=3600000;g.poll();calls=0;
  const result=await g.attachDelivery(async()=>{
    if(++calls===1)throw Error('Debugger timeout: Runtime.evaluate');
    return {state:calls<6?'unavailable':'active'};
  },()=>true,wait);
  assert.equal(result.state,'active');assert.equal(calls,6);
  for(const [state,expected] of [['ambiguous_loader',1],['preference_off',3],['active',1]]){
    calls=0;await g.attachDelivery(async()=>{calls++;return {state};},()=>true,wait);
    assert.equal(calls,expected);
  }
  calls=0;await g.attachDelivery(missing,()=>calls===0,wait);assert.equal(calls,1);
});

test('lid close, brief wake, long standby during attach, then slow app readiness',()=>{
  let now=0;const g=new RecoveryGate(()=>now),key='page';
  const disconnected=()=>g.fail(key,Error('Debugger disconnected'));
  disconnected();g.offline(false,false);
  now=2328000;assert.ok(g.poll()); // 20:49:56
  assert.equal(g.offline(false,false),false);
  assert.equal(disconnected().attempts,1);
  g.incomplete(true,false,false);
  now+=10439000;assert.ok(g.poll()); // 23:43:55
  assert.equal(g.incomplete(true,false,false),false);
  now+=16500;g.poll();
  assert.equal(g.fail(key,Error('Debugger timeout: Runtime.enable')).attempts,1);
  assert.equal(g.incomplete(true,false,false),false);
  for(let i=0;i<66;i++){
    now+=2000;assert.equal(g.poll(),false);
    if(g.ready(key))assert.equal(disconnected().blocked,false);
    assert.equal(g.incomplete(true,false,false),false);
  }
  assert.ok(g.state(key).attempts>3);
  now=g.state(key).nextAt;assert.ok(g.ready(key));
  assert.equal(g.incomplete(true,true,false),false);
  g.healthy(key,now-30000);assert.equal(g.state(key).attempts,0);
});

test('wake grace is bounded, protects late discovery and never reopens a hard failure',()=>{
  let now=0;const g=new RecoveryGate(()=>now);
  g.fail('hash',new IncompatibleCapture('Debugger timeout'));
  g.fail('unknown',Error('unexpected response'));
  g.offline(false,false);now+=3600000;g.poll();
  for(let elapsed=0;elapsed<=180000;elapsed+=2000){
    g.poll();
    assert.equal(g.offline(false,false),elapsed>=180000);
    assert.equal(g.incomplete(true,false,false),elapsed>=180000);
    assert.equal(g.incomplete(true,false,true),elapsed>=90000);
    assert.ok(!g.ready('hash')&&!g.ready('unknown'));
    now+=2000;
  }
  assert.equal(g.offline(true,false),false);
  g.offline(false,false);now+=45001;assert.ok(g.offline(false,false));
});

test('temporary failures back off, exhaust three retries, and require a new lifecycle or explicit reset',()=>{
  let now=0;const g=new RecoveryGate(()=>now),key='target';
  for(const delay of [2000,5000,15000]){
    assert.equal(g.ready(key),true);const state=g.fail(key,Error('Debugger timeout: Debugger.enable'));
    assert.equal(state.blocked,false);assert.equal(g.ready(key),false);now+=delay;assert.equal(g.ready(key),true);
  }
  assert.equal(g.fail(key,Error('Debugger disconnected')).blocked,true);now+=100000;assert.equal(g.ready(key),false);
  assert.equal(g.ready('new target'),true);g.reset(key);assert.equal(g.ready(key),true);
});
test('successful attachment must remain healthy for 30 seconds before renewing its retry budget',()=>{
  let now=0;const g=new RecoveryGate(()=>now);g.fail('t',Error('Debugger disconnected'));
  now=29000;g.healthy('t',0);assert.equal(g.state('t').attempts,1);
  now=30000;g.healthy('t',0);assert.equal(g.state('t').attempts,0);
});
test('changed code and unclassified failures stop immediately, never guessed into temporary errors',()=>{
  const g=new RecoveryGate();
  assert.equal(g.fail('hash',new IncompatibleCapture('Source hash mismatch')).kind,'incompatible');
  assert.equal(g.ready('hash'),false);
  assert.equal(g.fail('unknown',Error('Unexpected breakpoint response')).kind,'needs_review');assert.equal(g.ready('unknown'),false);
  assert.equal(isTemporary(Error('No script with given id')),true);
});
test('unsent originals survive replay and reopening without duplicates',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'capture-isolation-')),store=new Store(path.join(dir,'records.sqlite3'));
  const prediction={responseId:'native-result',sourceTurnId:'source',text:'Exact original, never sent.'};
  const receipt={kind:'receipt',target:{hostId:'local',threadId:'chat',latestTurnId:'source'},prediction};
  try{
    store.ingest(receipt);store.ingest(receipt);
    assert.equal(store.summary().predictions,1);assert.equal(store.summary().pairs,0);
    assert.equal(store.export()[0].text,prediction.text);
    const reopened=new Store(path.join(dir,'records.sqlite3'));try{assert.equal(reopened.export()[0].text,prediction.text);}finally{reopened.close();}
  }finally{store.close();fs.rmSync(dir,{recursive:true,force:true});}
});
