// Simulated app using a real Node inspector. Never connects to the desktop app.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { CDP } from './cdp.mjs';
const here=path.dirname(fileURLToPath(import.meta.url));
async function until(fn,ms=20000){const deadline=Date.now()+ms;while(Date.now()<deadline){const value=await fn();if(value)return value;await new Promise(r=>setTimeout(r,100));}throw Error('Fixture timed out');}

test('real recorder survives standby and delayed readiness, deduplicates replay and blocks incompatible code', {timeout:90000},async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'recorder-integration-')),code=path.join(dir,'recorder'),runtime=path.join(dir,'runtime');
  fs.mkdirSync(code);fs.mkdirSync(runtime);
  fs.copyFileSync(path.join(here,'update-profile.mjs'),path.join(code,'update-profile.mjs'));
  for(const n of ['recorder.mjs','delivery-health.mjs','store.mjs','history.mjs','history-sync.mjs','status.mjs','compatibility.mjs','recovery.mjs','cdp.mjs'])fs.copyFileSync(path.join(here,n),path.join(code,n));
  const fault=path.join(dir,'fail-once');fs.writeFileSync(fault,'1');
  const cdp=fs.readFileSync(path.join(code,'cdp.mjs'),'utf8').replace('export class CDP','class BaseCDP');
  fs.writeFileSync(path.join(code,'cdp.mjs'),cdp+`\nexport class CDP extends BaseCDP {call(method,params={}){if(method==='Debugger.getScriptSource'&&fs.existsSync(${JSON.stringify(fault)})){fs.unlinkSync(${JSON.stringify(fault)});return Promise.reject(Error('Debugger timeout: injected attachment fault'));}return super.call(method,params);}}\n`);
  // Advance only the recovery clock in this disposable child, never the app or OS.
  const clock=path.join(dir,'offset');fs.writeFileSync(clock,'0');
  const entry=path.join(code,'recorder.mjs');
  fs.writeFileSync(entry,fs.readFileSync(entry,'utf8').replace('new RecoveryGate()',`new RecoveryGate(()=>Date.now()+Number(fs.readFileSync(${JSON.stringify(clock)},'utf8')))`));
  const source='globalThis.captureFixture=function(target,prediction){\nlet live=prediction;\nlet catch_up=prediction;\nlet submission=prediction;\nlet interaction=prediction;\nreturn live;};\n//# sourceURL=app://-/assets/app-initial-fixture.js';
  const hooks=['live','catch_up','submission','interaction'].map(name=>({name,needle:'let '+name+'=prediction;',after:false,expression:'({kind:"receipt",site:"fixture",target,prediction})'}));
  const spec={sha256:createHash('sha256').update(source).digest('hex'),hooks};
  fs.writeFileSync(path.join(code,'capture-profile.json'),JSON.stringify({appVersion:'1.2.3.4',scripts:{'app-initial-fixture.js':spec}}));
  const app=spawn(process.execPath,['--inspect=127.0.0.1:0','-e','setInterval(()=>{},1000)'],{stdio:['ignore','ignore','pipe']});
  let stderr='',recorder,connection,server,outage=false;app.stderr.on('data',b=>stderr+=b);
  const status=()=>{try{return JSON.parse(fs.readFileSync(path.join(runtime,'status.json'),'utf8'));}catch{return null;}};
  try{
    const ws=await until(()=>stderr.match(/ws:\/\/127\.0\.0\.1:\d+\/[\w-]+/)?.[0]);
    connection=new CDP(ws);await connection.open();
    await connection.call('Runtime.evaluate',{expression:source});
    server=http.createServer((req,res)=>{res.setHeader('Content-Type','application/json');if(outage){res.statusCode=503;res.end('{}');}else res.end(JSON.stringify([{id:'fixture',type:'page',url:'app://-/index.html',webSocketDebuggerUrl:ws}]));});
    await new Promise(r=>server.listen(0,'127.0.0.1',r));
    recorder=spawn(process.execPath,['--no-warnings',entry,'run','1.2.3.4'],{env:{...process.env,COMPOSER_RECORDER_HOME:runtime,COMPOSER_RECORDER_ENDPOINT:`http://127.0.0.1:${server.address().port}/json/list`},stdio:['ignore','pipe','pipe']});
    let recorderErrors='';recorder.stderr.on('data',b=>recorderErrors+=b);
    const attached=await until(()=>{if(recorder.exitCode!==null)throw Error(recorderErrors);const s=status();return s?.targets?.[0]?.hooks.length===4&&s;});
    assert.equal(fs.existsSync(fault),false);assert.equal(Object.values(attached.recovery)[0].attempts,1);
    const db=new DatabaseSync(path.join(runtime,'records.sqlite3'),{readOnly:true});
    try{
      const count=()=>db.prepare("select count(*) n from events where kind='attached'").get().n;
      const before=count();outage=true;await until(()=>status()?.lastError?.includes('503'));
      assert.equal(status().targets[0].hooks.length,4);assert.equal(count(),before);outage=false;
      await until(()=>status()?.state==='recording');
      // Fixture events only: no native user submission is manufactured.
      const expression=`captureFixture({hostId:'local',threadId:'fixture-chat',latestTurnId:'fixture-source'},{responseId:'fixture-result',sourceTurnId:'fixture-source',text:'Unsent original retained exactly.'})`;
      await connection.call('Runtime.evaluate',{expression});await connection.call('Runtime.evaluate',{expression});
      await until(()=>db.prepare('select count(*) n from predictions').get().n===1);
      assert.equal(db.prepare('select text from predictions').get().text,'Unsent original retained exactly.');
      assert.equal(db.prepare('select count(*) n from pairs').get().n,0);
      const events=kind=>db.prepare('select count(*) n from events where kind=?').get(kind).n;
      const advance=ms=>{fs.writeFileSync(clock+'.next',String(ms));fs.renameSync(clock+'.next',clock);};
      await connection.call('Runtime.evaluate',{expression:`console.info('__PERSONAL_DRAFT',JSON.stringify({kind:'completed',responseId:'unique'}))`});
      await until(()=>events('personal_draft_completed')===1);
      advance(2328000);
      await until(()=>events('capture_resume')===1);
      assert.equal(count(),before);
      // Force a reconnect while the renderer is still unavailable at the brief wake.
      fs.writeFileSync(fault,'1');fs.writeFileSync(path.join(runtime,'reconnect'),'1');
      await until(()=>events('capture_recovery')===2);
      fs.writeFileSync(fault,'1');advance(12767000);
      await until(()=>events('capture_resume')===2&&events('capture_recovery')===3);
      await until(()=>count()===before+1&&status()?.state==='recording');
      const result=await connection.call('Runtime.evaluate',{expression});
      assert.equal(result.result.type,'object');
      await until(()=>events('receipt')>=12);
      assert.equal(events('receipt'),12); // four sites per invocation, three invocations
      assert.equal(events('personal_draft_completed'),1);
      assert.equal(db.prepare('select count(*) n from predictions').get().n,1);
      // A changed bundle is a hard stop, with no recurring attachment attempts.
      await connection.call('Runtime.evaluate',{expression:'globalThis.fixtureChanged=1;\n//# sourceURL=app://-/assets/app-initial-unreviewed.js'});
      await until(()=>Object.values(status()?.recovery??{}).some(s=>s.kind==='incompatible'&&s.blocked));
      const attempts=count();await new Promise(r=>setTimeout(r,2400));assert.equal(count(),attempts);
      assert.equal(db.prepare('select text from predictions').get().text,'Unsent original retained exactly.');
    }finally{db.close();}
    fs.writeFileSync(path.join(runtime,'stop'),'test complete');await until(()=>recorder.exitCode!==null);
    assert.equal(recorder.exitCode,0,recorderErrors);
  }finally{
    recorder?.kill();if(connection)await connection.detach();app.kill();if(server)await new Promise(r=>server.close(r));
    await new Promise(r=>setTimeout(r,150));fs.rmSync(dir,{recursive:true,force:true});
  }
});
