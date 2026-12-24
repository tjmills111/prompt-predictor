import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {resolveProfile} from './update-profile.mjs';
import {captureLocations} from './compatibility.mjs';

const base = JSON.parse(fs.readFileSync(new URL('capture-profile.json',import.meta.url)));
const changed='99.1.1.0';
const sha=b=>createHash('sha256').update(b).digest('hex');
function setup(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'capture-update-test-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const archive=path.join(root,'webview.asar'), cache=path.join(root,'cache.json');
  const specs=Object.values(base.scripts).flatMap(s=>s.hooks);
  const site=name=>specs.find(h=>h.name===name).needle;
  const files={};
  for(const [name,spec] of Object.entries(base.scripts)){
    const key=name.split('.')[0]+'.1111.js';
    files[key]=spec.hooks.some(h=>h.name==='live')
      ? ['requestUserMessagePrediction(d,p)','f.sourceTurnId===n.turnId',site('live'),'Cumberbatch background prediction did not finish',
         site('interaction'),'if("shown"===n)','if("accepted"===n)'].join(';')
      : ['requestUserMessagePrediction(l,a)',site('catch_up'),'staleTime:1/0',site('submission'),
         '"cloud"===t.hostKind?t.sourceThreadId:n','t.predictionThreadId','t.predictionTurnId'].join(';');
  }
  const write=()=>{
    const entries={},parts=[];let size=0;
    for(const [name,text] of Object.entries(files)){
      const b=Buffer.from(text);
      entries[name]={size:b.length,offset:String(size),integrity:{algorithm:'SHA256',hash:sha(b)}};
      parts.push(b);size+=b.length;
    }
    let tree={files:entries};
    for(const dir of ['async','assets','webview'])tree={files:{[dir]:tree}};
    const header=Buffer.from(JSON.stringify(tree)),prefix=Buffer.alloc(16);
    prefix.writeUInt32LE(4,0);prefix.writeUInt32LE(header.length+8,4);prefix.writeUInt32LE(header.length,12);
    fs.writeFileSync(archive,Buffer.concat([prefix,header,...parts]));
  };
  write();
  return {root,cache,files,write,archive,site,resolve:()=>resolveProfile(base,changed,archive,cache)};
}

test('reviewed version never needs package I/O',()=>{
  assert.equal(resolveProfile(base,base.appVersion,'absent','absent').mode,'reviewed');
});
test('validated mapping is cached without expressions and loaded scripts are still pinned',t=>{
  const {resolve,cache,archive,files}=setup(t);
  const result=resolve();
  assert.equal(result.mode,'validated');
  assert.equal(fs.readFileSync(cache,'utf8').includes('expression'),false);
  fs.unlinkSync(archive);
  assert.equal(resolve().mode,'cached');
  for(const [name,spec] of Object.entries(resolve().profile.scripts)){
    assert.equal(captureLocations(files[name],spec).length,2);
    assert.throws(()=>captureLocations(files[name]+'!',spec),/hash mismatch/);
  }
});
for(const failure of ['absent','ambiguous','duplicate site','changed context','corrupt bytes','truncated header']){
  test(failure+' refuses migration and leaves prior mapping intact',t=>{
    const {files,write,archive,cache,site,resolve}=setup(t);
    const name=Object.keys(files).find(n=>files[n].includes(site('live')));
    if(failure==='absent')delete files[name];
    if(failure==='ambiguous')files[name.replace('1111','2222')]=files[name];
    if(failure==='duplicate site')files[name]+=site('live');
    if(failure==='changed context')files[name]=files[name].replace('f.sourceTurnId','x.sourceTurnId');
    write();
    if(failure==='corrupt bytes'){
      const b=fs.readFileSync(archive);b[b.length-1]^=1;fs.writeFileSync(archive,b);
    }
    if(failure==='truncated header')fs.truncateSync(archive,9);
    fs.writeFileSync(cache,'{"key":"previous"}');
    assert.throws(resolve);
    assert.equal(fs.readFileSync(cache,'utf8'),'{"key":"previous"}');
  });
}
test('unsupported update exits once, before debugger or database access, and releases the lock',t=>{
  const {root}=setup(t);
  const entry=fileURLToPath(new URL('recorder.mjs',import.meta.url));
  const res=spawnSync(process.execPath,['--no-warnings',entry,'run',changed,path.join(root,'absent')],{
    env:{...process.env,COMPOSER_RECORDER_HOME:root,COMPOSER_RECORDER_ENDPOINT:'invalid'},timeout:5000,windowsHide:true});
  assert.equal(res.status,42,String(res.stderr));
  assert.equal(JSON.parse(fs.readFileSync(path.join(root,'status.json'))).state,'incompatible_update');
  for(const file of ['recorder.lock','records.sqlite3'])assert.equal(fs.existsSync(path.join(root,file)),false);
});

// Opt-in historical replay. Both inputs stay read-only. Do not use the live cache.
if (process.env.REPLAY_PROFILE && process.env.REPLAY_ARCHIVE) {
  test('previous reviewed profile migrates to the independently verified installed profile',t=>{
    const {cache}=setup(t);
    const previous=JSON.parse(fs.readFileSync(process.env.REPLAY_PROFILE,'utf8'));
    assert.notEqual(previous.appVersion,base.appVersion);
    for (const mode of ['validated','cached']) {
      const start=performance.now();
      const result=resolveProfile(previous,base.appVersion,process.env.REPLAY_ARCHIVE,cache);
      t.diagnostic(mode+' took '+(performance.now()-start).toFixed(2)+' ms');
      assert.equal(result.mode,mode);
      assert.deepEqual(result.profile,base);
    }
  });
}
