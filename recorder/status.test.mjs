import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {writeStatus} from './status.mjs';

test('a Windows reader lock defers a heartbeat without losing the prior snapshot; next write recovers',{skip:process.platform!=='win32'},async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'composer-status-test-')),file=path.join(dir,'status.json');
  let child,exited;
  try {
    assert.equal(writeStatus(file,{state:'recording',sequence:1}),true);
    child=spawn('powershell.exe',['-NoProfile','-Command',"$stream=[IO.File]::Open($env:COMPOSER_STATUS_TEST,'Open','Read','Read'); [Console]::WriteLine('locked'); [Console]::ReadLine() | Out-Null; $stream.Dispose()"],{windowsHide:true,env:{...process.env,COMPOSER_STATUS_TEST:file}});
    exited=once(child,'exit');
    const [ready]=await once(child.stdout,'data');assert.match(ready.toString(),/locked/);
    assert.equal(writeStatus(file,{state:'recording',sequence:2}),false);
    assert.equal(JSON.parse(fs.readFileSync(file,'utf8')).sequence,1);
    child.stdin.end('\n');await exited;child=null;
    assert.equal(writeStatus(file,{state:'recording',sequence:3}),true);
    assert.equal(JSON.parse(fs.readFileSync(file,'utf8')).sequence,3);
    assert.throws(()=>writeStatus(path.join(dir,'missing','status.json'),{}),{code:'ENOENT'});
  } finally {
    if(child){child.stdin.end('\n');await exited;}
    for(const name of ['status.json','status.json.tmp'])fs.rmSync(path.join(dir,name),{force:true});
    fs.rmdirSync(dir);
  }
});
