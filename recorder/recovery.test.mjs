import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from './store.mjs';
import { RecoveryGate, IncompatibleCapture, isTemporary } from './recovery.mjs';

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
