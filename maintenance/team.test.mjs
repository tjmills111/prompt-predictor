import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {prepare,state,summarize,verify} from './team.mjs';
import {profiles,digest} from '../delivery/profile.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
function home(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'team fixture '));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return path.join(dir,'GreyPredictionComposer');
}
test('fresh install, repeat preserves account, settings and history, removed stays removed',t=>{
  const dir=home(t);
  assert.equal(state(root,dir),'fresh');
  assert.equal(prepare(root,dir),'installed');
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'capture/personal-drafts.json'))).defaultMode,'04');
  fs.writeFileSync(path.join(dir,'settings.json'),JSON.stringify({account_sha256:digest('test')}));
  fs.unlinkSync(path.join(dir,'enroll-once'));
  const db=path.join(dir,'capture/records.sqlite3');
  fs.writeFileSync(db,'history');
  assert.equal(prepare(root,dir),'installed');
  assert.equal(fs.readFileSync(db,'utf8'),'history');
  assert.equal(fs.existsSync(path.join(dir,'enroll-once')),false);
  fs.writeFileSync(path.join(dir,'removed'),'');
  assert.throws(()=>prepare(root,dir),/removed/);
});
test('existing and altered installs fail closed',t=>{
  const dir=home(t);
  fs.mkdirSync(dir);
  assert.throws(()=>prepare(root,dir),/Existing/);
  const other=home(t);
  prepare(root,other);
  fs.appendFileSync(path.join(other,'app/delivery/04.txt'),'x');
  assert.throws(()=>prepare(root,other),/mismatch/);
});
test('team prompts have a single response contract and independent identities',()=>{
  const m=verify(root);
  for(const p of Object.values(profiles())){
    assert.equal(p.prompt.split('Return only JSON matching this schema:').length,2);
    assert.equal(digest(p.prompt),p.formattedHash);
    assert.ok(Object.values(m.prompts).includes(p.originalHash));
  }
});
test('current receipt requires fresh compatible recorder and expected 04 version',()=>{
  const delivery={state:'active'};
  const now=new Date().toISOString();
  const info={state:'recording',at:now,startedAt:now,
    targets:[{connected:true,capture:{state:'compatible'},delivery}]};
  assert.equal(summarize(info,true).received04,false);
  delivery.lastReceipt={version:profiles()['04'].promptVersion,at:info.at};
  assert.equal(summarize(info,true).received04,true);
  assert.equal(summarize(info,false).received04,false);
  delivery.lastReceipt.at=new Date(Date.parse(now)-1).toISOString();
  assert.equal(summarize(info,true).received04,false);
  delivery.lastReceipt.at=now;
  delivery.lastReceipt.version='old';
  assert.equal(summarize(info,true).received04,false);
  info.at='2020-01-01';
  assert.equal(summarize(info,true).active,false);
});
