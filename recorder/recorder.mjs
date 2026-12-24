import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { randomUUID, createHash } from 'node:crypto';

import { spawn } from 'node:child_process';
import { DeliveryHealth } from './delivery-health.mjs';
import { CDP } from './cdp.mjs';
import { Store } from './store.mjs';
import { recorderProcessAlive, writeStatus as saveStatus } from './status.mjs';
import { captureLocations, captureCompatibility, requiredHooks } from './compatibility.mjs';
import { RecoveryGate, IncompatibleCapture } from './recovery.mjs';

const here=path.dirname(fileURLToPath(import.meta.url));
let captureProfile=JSON.parse(fs.readFileSync(path.join(here,'capture-profile.json'),'utf8'));
const runtime=process.env.COMPOSER_RECORDER_HOME || path.join(os.homedir(),'AppData','Local','GreyPredictionComposer','capture');
fs.mkdirSync(runtime,{recursive:true});
const file=n=>path.join(runtime,n), cmd=process.argv[2]??'run';
const statusFile=file('status.json'), stopFile=file('stop'), lockFile=file('recorder.lock');
const writeStatus=s=>saveStatus(statusFile,s);
if(cmd==='stop'){fs.writeFileSync(stopFile,'requested');console.log('Stop requested; check status for breakpoint cleanup.');}
else if(cmd==='reconnect'){fs.writeFileSync(file('reconnect'),'requested');console.log('Recorder-only reconnect requested; app stays open.');}
else if(cmd==='status'){const s=fs.existsSync(statusFile)?JSON.parse(fs.readFileSync(statusFile,'utf8')):{state:'not_started'};const alive=recorderProcessAlive(s),age=s.at?(Date.now()-Date.parse(s.at))/1000:null;console.log(JSON.stringify({...s,savedState:s.state,state:s.state==='recording'&&(!alive||age>20)?'not_running_or_stale':s.state,processAlive:alive,heartbeatAgeSeconds:age},null,2));}
else if(cmd==='export'){const s=new Store(file('records.sqlite3'));try{process.stdout.write(JSON.stringify(s.export(),null,2)+'\n');}finally{s.close();}}
else if(cmd==='run')await run();else throw Error('Use run, status, stop, reconnect or export');

async function run(){
  if(fs.realpathSync(runtime).toLowerCase().includes('\\packages\\'))throw Error('Run recorder from native Windows, not a redirected packaged-app runtime');
  let lock;
  try {
    lock=fs.openSync(lockFile,'wx');
  } catch(error) {
    if(error.code!=='EEXIST')throw error;
    const existing=fs.readFileSync(lockFile,'utf8');
    let prior;
    try{prior=JSON.parse(existing);}catch{throw Error('Unreadable recorder lock; inspect before removing');}
    if(recorderProcessAlive(prior)){console.log('Recorder already running: '+prior.pid);return;}
    if(fs.readFileSync(lockFile,'utf8')!==existing)throw Error('Recorder lock changed during startup');
    fs.unlinkSync(lockFile);
    lock=fs.openSync(lockFile,'wx');
  }
  const startedAt=new Date().toISOString();
  fs.writeFileSync(lock,JSON.stringify({pid:process.pid,startedAt,appVersion:process.argv[3]??captureProfile.appVersion}));
  fs.rmSync(stopFile,{force:true});fs.rmSync(file('reconnect'),{force:true});
  let profileMode='reviewed';
  // Only the background Run action supplies an installed build. The app is already open.
  if(process.argv[3]){
    try {
      const {resolveProfile}=await import('./update-profile.mjs');
      const resolved=resolveProfile(captureProfile,process.argv[3],process.argv[4],file('capture-mapping.json'));
      captureProfile=resolved.profile;
      profileMode=resolved.mode;
    } catch(error) {
      try {
        writeStatus({at:new Date().toISOString(),startedAt,pid:process.pid,state:'incompatible_update',
          appVersion:process.argv[3],lastError:error.message,targets:[]});
      } finally { fs.closeSync(lock);fs.unlinkSync(lockFile); }
      process.exitCode=42;
      return;
    }
  }
  const store=new Store(file('records.sqlite3')),clients=new Map(),marker='__COMPOSER_RECORDER_'+randomUUID();
  const recovery=new RecoveryGate();
  const targetKey=t=>t.id+':'+t.webSocketDebuggerUrl;
  const fail=(c,error)=>{c.error=error.message; c.failure=error;lastError=error.message;};
  const endpoint=process.env.COMPOSER_RECORDER_ENDPOINT??'http://127.0.0.1:19227/json/list';
  const endpointUrl=new URL(endpoint);if(endpointUrl.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(endpointUrl.hostname))throw Error('Recorder endpoint must be loopback');
  let stopping=false,fatal=null,lastError=null,history=null,historyError=null,lastState=null;
  process.on('SIGINT',()=>{stopping=true;});process.on('SIGTERM',()=>{stopping=true;});
  store.event('recorder_started',{pid:process.pid,manifestVersion:captureProfile.appVersion,profileMode,coverage:'delivered results while attached'});
  let summary;
  let lastNotice=-Infinity;
  function notifyDelivery(reason){
    if(stopping||process.env.COMPOSER_RECORDER_ENDPOINT||process.env.COMPOSER_RECORDER_HOME)return;
    try{
      store.event('personal_draft_warning',{reason});
      // One desktop notice per minute across pages, even during reconnects.
      if(performance.now()-lastNotice<60000)return;
      lastNotice=performance.now();
      const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-WindowStyle','Hidden','-File',
        path.join(here,'../maintenance/Recorder.ps1'),'-Action','DeliveryNotice'],
        {windowsHide:true,stdio:'ignore'});
      child.on('error',()=>{});child.unref();
    }catch{ /* The reason remains in status even if Windows can't notify. */ }
  }
  const snapshot=state=>({at:new Date().toISOString(),startedAt,pid:process.pid,state,runtime,database:file('records.sqlite3'),appVersion:captureProfile.appVersion,profileMode,endpoint,recovery:Object.fromEntries(recovery.entries),targets:[...clients.values()].map(c=>({id:c.target.id,hooks:[...c.hooks],delivery:c.delivery?.snapshot(),error:c.error,connected:c.ws.readyState===WebSocket.OPEN,capture:captureCompatibility(c.hooks,c.scriptNames,captureProfile,c.error)})),history,historyError,lastError,...(summary??=store.summary())});
  const detach=async(c,reason)=>{c.disposing=true;await c.queue;const result=await c.detach();store.event('detached',{targetId:c.target.id,reason,...result});clients.delete(c.target.id);return result;};
  async function arm(c,script){
    if(c.disposing)return;const epoch=c.epoch;
    const name=script.url.split('/').pop();c.scriptNames.add(name);
    if(/^(app-initial-|initialize-app-host-services-).*\.js$/.test(name)&&!Object.hasOwn(captureProfile.scripts,name))throw new IncompatibleCapture('Unreviewed capture bundle: '+name);
    const captureSpec=Object.hasOwn(captureProfile.scripts,name)?captureProfile.scripts[name]:null;
    if(!captureSpec||c.processed.has(script.scriptId))return;
    c.processed.add(script.scriptId);
    const {scriptSource:source}=await c.call('Debugger.getScriptSource',{scriptId:script.scriptId});
    if(c.disposing||epoch!==c.epoch)return;
    let locations=[];
    try{locations=captureLocations(source,captureSpec);}catch(error){throw new IncompatibleCapture(name+': '+error.message);}
    for(const {hook,lineNumber,columnNumber} of locations){
      const possible=await c.call('Debugger.getPossibleBreakpoints',{start:{scriptId:script.scriptId,lineNumber,columnNumber},end:{scriptId:script.scriptId,lineNumber,columnNumber:columnNumber+60},restrictToFunction:true});
      const loc=possible.locations[0];if(!loc)throw new IncompatibleCapture('No breakpoint at '+hook.name);
      const condition=`(()=>{try{const v=${hook.expression};console.info(${JSON.stringify(marker)},JSON.stringify(v));}catch(e){console.info(${JSON.stringify(marker)},JSON.stringify({kind:'hook_error',site:${JSON.stringify(hook.name)},error:String(e)}));}return false;})()`;
      const bp=await c.call('Debugger.setBreakpoint',{location:loc,condition});c.breakpoints.push(bp.breakpointId);c.hooks.add(hook.name);
      if(epoch!==c.epoch){await c.call('Debugger.removeBreakpoint',{breakpointId:bp.breakpointId});c.hooks.delete(hook.name);return;}
      store.event('hook_armed',{targetId:c.target.id,hook:hook.name,script:name,location:bp.actualLocation,sourceHash:captureSpec.sha256});
    }
  }
  let dirty=true;
  async function connect(target){
    const ws=new URL(target.webSocketDebuggerUrl);
    if(ws.protocol!=='ws:'||ws.hostname!=='127.0.0.1'||(!process.env.COMPOSER_RECORDER_ENDPOINT&&ws.port!=='19227'))
      throw Error('Expected local app debugger');
    const c=new CDP(target.webSocketDebuggerUrl);c.target=target;c.hooks=new Set();c.scriptNames=new Set();c.processed=new Set();c.error=null;c.queue=Promise.resolve();clients.set(target.id,c);
    c.healthySince=null;c.disposing=false;c.epoch=0;
    c.on('fault',e=>fail(c,e));
    c.on('disconnected',()=>store.event('connection_closed',{targetId:target.id}));
    c.on('Runtime.consoleAPICalled',m=>{
      const transportKey=()=>createHash('sha256').update(JSON.stringify([target.id,m.executionContextId,m.timestamp,m.args[1].value])).digest('hex');
      if(m.args?.[0]?.value==='__PERSONAL_DRAFT'){
        try{
          const e=JSON.parse(m.args[1].value);
          // Runtime.enable can replay the same console event on reconnect.
          if(['requested','completed','return_result','timeout_retry','error','skipped_by_rate','mismatch','prompt_hash_mismatch','native_unloaded','native_fallback','incompatible_response','selection'].includes(e.kind)){
            if(!store.diagnostic(e,new Date(m.timestamp).toISOString(),transportKey()))return;
          }
          c.delivery?.onEvent(e);
        }catch{ /* Optional diagnostics cannot interrupt capture. */ }
        return;
      }
      if(m.args?.[0]?.value!==marker||typeof m.args?.[1]?.value!=='string')return;
      try{const data=JSON.parse(m.args[1].value);data.targetId=target.id;data.appVersion=captureProfile.appVersion;
        data.transportKey=transportKey();
        store.ingest(data,new Date(m.timestamp).toISOString());
        if(data.kind==='receipt'||data.kind==='submission') dirty=true;
        if(data.kind==='receipt')try{c.delivery?.receipt(data.target,data.prediction);}catch{}
        if(data.kind==='hook_error')fail(c,new IncompatibleCapture(data.error));
      }catch(e){fatal=e;stopping=true;}
    });
    const schedule=script=>{const epoch=c.epoch;c.queue=c.queue.then(()=>{if(!c.failure&&epoch===c.epoch)return arm(c,script);}).catch(e=>{if(epoch===c.epoch)fail(c,e);});};
    c.on('Debugger.scriptParsed',schedule);
    c.on('Runtime.executionContextsCleared',()=>{c.epoch++;c.hooks.clear();c.scriptNames.clear();c.processed.clear();c.error=null;c.failure=null;c.healthySince=null;recovery.reset(targetKey(target));store.event('coverage_gap',{targetId:target.id,reason:'renderer context reset'});});
    try{await c.open();await c.call('Runtime.enable');await c.call('Debugger.enable');await c.queue;if(c.failure)throw c.failure;store.event('attached',{targetId:target.id,hooks:[...c.hooks]});}catch(e){c.error=e.message;await detach(c,'attach_failed');throw e;}
  }
  const historyDbPath=path.join(os.homedir(),'.codex','thread_history_1.sqlite');
  function checkPause(){
    if(!recovery.poll())return;
    store.event('capture_resume',{wakeUntil:recovery.wakeUntil});
    for(const c of clients.values()){c.healthySince=null;c.checkSocket=true;}
  }
  let lastStatusAt=0,reportedState,reportedHistory;
  let lastHistorySyncAt=0;
  const HISTORY_SYNC_INTERVAL_MS=60000;
  try{
    while(!stopping&&!fs.existsSync(stopFile)){
      let targets=[],endpointAvailable=false;
      try{const response=await fetch(endpoint,{signal:AbortSignal.timeout(3000)});if(!response.ok)throw Error('Debugger HTTP '+response.status);targets=(await response.json()).filter(t=>t.type==='page'&&t.url==='app://-/index.html'&&t.webSocketDebuggerUrl);endpointAvailable=true;lastError=null;}catch(e){lastError='Debug endpoint unavailable: '+e.message;}
      // A missing endpoint must never trigger a launch or terminate a user app.
      checkPause();
      if(recovery.offline(endpointAvailable,[...clients.values()].some(c=>c.ws.readyState===WebSocket.OPEN)))break;
      if(fs.existsSync(file('reconnect'))){fs.unlinkSync(file('reconnect'));recovery.entries.clear();for(const c of [...clients.values()])await detach(c,'requested_recorder_reconnect');}
      for(const c of [...clients.values()]){
        if(c.checkSocket&&!c.failure&&c.ws.readyState===WebSocket.OPEN){
          c.checkSocket=false;
          // A socket can still look open after suspend. Leave working hooks in place.
          try{await c.call('Runtime.evaluate',{expression:'0',returnByValue:true});}catch(e){if(!c.failure)fail(c,e);}
        }
        if(c.failure||c.ws.readyState===WebSocket.CLOSED){const state=recovery.fail(targetKey(c.target),c.failure??Error('Debugger disconnected'));store.event('capture_recovery',{targetId:c.target.id,...state});await detach(c,'capture_recovery');}
        else if(endpointAvailable&&!targets.some(t=>t.id===c.target.id))await detach(c,'target_closed');
      }
      for(const target of targets)if(!clients.has(target.id)&&recovery.ready(targetKey(target)))try{await connect(target);}catch(e){lastError=e.message;store.event('capture_recovery',{targetId:target.id,...recovery.fail(targetKey(target),e)});}
      for(const c of clients.values())if(c.ws.readyState===WebSocket.OPEN&&!c.error){
        await c.queue;
        // Attach independently after the live recorder has verified all four sites.
        if(c.deliveryEpoch!==c.epoch && requiredHooks.every(h=>c.hooks.has(h))){
          c.deliveryEpoch=c.epoch;
          if(!process.env.COMPOSER_RECORDER_ENDPOINT && !process.env.COMPOSER_RECORDER_HOME){
            const epoch=c.epoch, health=c.delivery=new DeliveryHealth(notifyDelivery);
            const current=()=>!c.disposing && c.epoch===epoch && !stopping && !c.failure;
            import('../delivery/control.mjs').then(async ({attach,readState})=>{
              if(!current())return;
              if(!fs.existsSync(file('personal-drafts.json')))return health.attached({state:'missing_selection'});
              const {profiles,choose}=await import('../delivery/profile.mjs');
              health.profiles=(await import('../delivery/preferences.mjs')).effectiveProfiles();
              health.selected=id=>choose(readState(),id);
              const result=await recovery.attachDelivery(()=>attach(c,captureProfile.appVersion,readState()),current);
              if(!current())return;
              health.attached(result);
              store.event('personal_draft_attach',{state:result.state,revision:result.revision,loader:result.loader});
            }).catch(()=>{if(current())health.attached({state:'unavailable'});});
          }
        }
        if(requiredHooks.every(h=>c.hooks.has(h))){c.healthySince??=Date.now();recovery.healthy(targetKey(c.target),c.healthySince);}
      }
      const now=Date.now();
      // Receipts/submissions wake the queue. No history polling when idle.
      if(dirty || ((history?.pending || historyError) && now-lastHistorySyncAt>=HISTORY_SYNC_INTERVAL_MS)){
        dirty=false;
        try {
          history=store.syncPending(historyDbPath);
          historyError=null;
        } catch(e) { historyError=e.message; }
        lastHistorySyncAt=Date.now();
      }
      const complete=[...clients.values()].filter(c=>c.ws.readyState===WebSocket.OPEN&&!c.error&&requiredHooks.every(h=>c.hooks.has(h))).length;
      const state=complete&&complete===targets.length&&!historyError?'recording':targets.length?'partial_or_unsupported':'waiting_for_app_debug_connection';
      // A pause can also span a pending attachment or cleanup call.
      checkPause();
      const hardFailure=targets.some(t=>{const s=recovery.state(targetKey(t));return s.blocked&&s.kind!=='temporary';});
      if(process.argv[3] && recovery.incomplete(endpointAvailable,complete,hardFailure)){
        lastError='Capture hooks incomplete after recovery window';
        process.exitCode=42;
        break;
      }
      if(state!==lastState){store.event('coverage_state',{state,previous:lastState,error:lastError,historyError,capture:[...clients.values()].map(c=>captureCompatibility(c.hooks,c.scriptNames,captureProfile,c.error))});lastState=state;}
      if(history!==reportedHistory || state!==reportedState) summary=null;
      if(now-lastStatusAt>=10000 || state!==reportedState || history!==reportedHistory){writeStatus(snapshot(state));lastStatusAt=now;reportedState=state;reportedHistory=history;}
      await new Promise(r=>setTimeout(r,2000));
    }
  }catch(e){fatal=e;lastError=e.message;}
  finally{
    try{history=store.syncPending(historyDbPath);}catch(e){historyError=e.message;}
    summary=null;
    const cleanup=[];for(const c of [...clients.values()])cleanup.push(await detach(c,'recorder_stopped'));
    store.event('recorder_stopped',{error:fatal?.message??null,cleanup});writeStatus({...snapshot(fatal?'failed':process.exitCode===42?'incompatible_update':'stopped'),cleanup});
    store.close();fs.closeSync(lock);fs.unlinkSync(lockFile);if(fatal){console.error(fatal);process.exitCode=1;}
  }
}
