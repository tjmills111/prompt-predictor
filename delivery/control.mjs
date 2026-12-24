import {effectiveProfiles} from './preferences.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {CDP} from '../recorder/cdp.mjs';
import {version,profiles,choose,chatId,change,digest} from './profile.mjs';
import {install} from './sampler.mjs';
import {policyDecision} from './policy.mjs';

const bindings={
  J3me:'366b93df968376c78cc0eeeb5f1b50c44f69a0539bde5b48dc2086effef7796d',
  iQ1J:'31624008f361dc52597233f917ed81952cf5ef2b4933be0193c1cc4585dd612f',
  nQsk:'b8316eb4934e86151ee86e30e7eff09239e03b64b74ec67ca6520026826d658c',
  YT6X:'8c992935710c4a08ad6fd201a782b57303f6ed0ba5629a02ef63181f4ee6a479',
  ZG9f:'ab75e602ab8a5fb7a0b515724515aa7a2c243679664a31512c1d71289a1b35b6'
};
const runtime=path.join(os.homedir(),'AppData/Local/GreyPredictionComposer/capture');
const settings=path.join(runtime,'personal-drafts.json');
export function readState(){
  if(!fs.existsSync(settings))return {enabled:false,trialThread:null};
  return parseSelection(JSON.parse(fs.readFileSync(settings,'utf8')));
}
export function parseSelection(state){
  if(typeof state?.enabled!=='boolean')throw Error('Invalid personal draft selection');
  // Existing settings predate global selection and meant Original plus a possible 04 exception.
  const defaultMode=state.defaultMode===undefined?'baseline':state.defaultMode;
  if(!['04','baseline'].includes(defaultMode))throw Error('Invalid personal draft default');
  // Older selections may contain a retired formatThread. All 04 chats now use formatting.
  return {enabled:state.enabled,defaultMode,trialThread:state.trialThread==null?null:chatId(state.trialThread)};
}
export function payload(state){
  const account=state.enabled?JSON.parse(fs.readFileSync(path.join(runtime,'../settings.json'),'utf8')).account_sha256:null;
  if(state.enabled&&!/^[a-f0-9]{64}$/.test(account))throw Error('Missing personal account binding');
  const p={...state,account,bindings,prompts:state.enabled?effectiveProfiles():{}};
  p.engine=digest(JSON.stringify({...p,trialThread:null})+install+choose+policyDecision).slice(0,16);
  p.revision=digest(JSON.stringify([p.engine,p.trialThread])).slice(0,16);
  return p;
}
export async function evaluate(c,expression){
  const result=await c.call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
  if(result.exceptionDetails)throw Error('Renderer refused operation: '+result.exceptionDetails.text);
  return result.result.value;
}
export async function attach(c,appVersion,state=readState()){
  if(state.enabled&&!/^\d+\.\d+\.\d+\.\d+$/.test(appVersion))return {state:'unreviewed'};
  const file=path.join(runtime,'../settings.json');
  if(state.enabled&&!fs.existsSync(file)){
    const pending=path.join(runtime,'../enroll-once');
    if(!fs.existsSync(pending))throw Error('Missing enrollment');
    const result=await evaluate(c,'('+install+')('+JSON.stringify({enabled:true,bindOnly:true,bindings})+','+choose+','+policyDecision+')');
    if(result.state!=='bound')return result;
    if(!/^[a-f0-9]{64}$/.test(result.account))throw Error('Invalid enrollment');
    if(!fs.existsSync(file)){
      fs.writeFileSync(file,JSON.stringify({account_sha256:result.account}),{flag:'wx'});
      fs.unlinkSync(pending);
    }
  }
  const p=payload(state);
  return evaluate(c,'('+install+')('+JSON.stringify(p)+','+choose+','+policyDecision+')');
}
const statusExpr='globalThis.__personalDraftSampler?.status()??{state:"native"}';
async function inPages(fn){
  const pages=await (await fetch('http://127.0.0.1:19227/json/list',{signal:AbortSignal.timeout(2500)})).json();
  const result=[];
  for(const page of pages.filter(p=>p.type==='page'&&p.url==='app://-/index.html')){
    if(!page.webSocketDebuggerUrl.startsWith('ws://127.0.0.1:19227/'))throw Error('Expected local renderer');
    const c=new CDP(page.webSocketDebuggerUrl);
    try{await c.open();result.push(await fn(c));}finally{c.ws.close();}
  }
  if(!result.length)throw Error('No open local renderer');
  return result;
}
export function auditReceipt(row, expected, events) {
  const p=JSON.parse(row.raw_json), proof=p.personalDraft;
  const profile=proof && expected[proof.mode];
  const matches=profile ? profile.formattedHash===p.predictionProfileHash &&
    profile.formattedHash===proof.formattedHash && profile.originalHash===proof.originalHash &&
    profile.promptVersion===p.promptVersion && row.source_turn_id===p.sourceTurnId : null;
  const evidence=events.filter(e=>e.threadId===row.thread_id&&e.sourceTurnId===row.source_turn_id&&
    e.formattedHash===profile?.formattedHash&&e.model===profile?.model&&e.requestedEffort===profile?.effort);
  const completed=evidence.filter(e=>e.kind==='completed'&&e.responseId===p.responseId);
  const settingsMatch=profile ? p.model===profile.model && proof.model===profile.model &&
    p.configuredReasoningEffort===profile.effort && proof.requestedEffort===profile.effort &&
    (p.reasoningEffort==null||p.reasoningEffort===profile.effort) &&
    completed.every(e=>(e.reportedModel==null||e.reportedModel===profile.model) &&
      (e.reportedEffort==null||e.reportedEffort===profile.effort)) : null;
  return {at:row.first_seen,thread:row.thread_id,turn:row.source_turn_id,version:p.promptVersion,
    settingsMatch,reportedModel:completed.find(e=>e.reportedModel!=null)?.reportedModel??null,
    model:p.model,requested:p.configuredReasoningEffort,source:p.parentReasoningEffort,
    reported:proof?p.reasoningEffort:null,responseId:p.responseId,hashMatches:matches,
    linked:!!(matches&&settingsMatch&&p.responseId&&evidence.some(e=>e.kind==='requested')&&completed.length),
    effortCaution:proof && !p.reasoningEffort && p.parentReasoningEffort!==p.configuredReasoningEffort
      ?'Backend may inherit source effort':undefined};
}
export function returnEvidence(row, events) {
  const {responseId}=JSON.parse(row.raw_json);
  const matches=events.filter(e=>responseId&&e.prediction_id===row.id&&e.responseId===responseId);
  return {
    lastCatchUpAt:matches.find(e=>e.kind==='receipt'&&e.site==='catch_up')?.at??null,
    lastShownAt:matches.find(e=>e.kind==='interaction'&&e.action==='shown')?.at??null
  };
}
export function latest(id) {
  const db=new DatabaseSync(path.join(runtime,'records.sqlite3'),{readOnly:true});
  try{
    const rows=db.prepare(`SELECT id,first_seen,thread_id,source_turn_id,raw_json FROM predictions WHERE host='local' ${id?'AND thread_id=?':''} ORDER BY first_seen DESC LIMIT 3`).all(...id?[id]:[]);
    // A bounded verification read on demand. No background scans or exposure of draft text.
    const events=db.prepare(`SELECT payload_json FROM (SELECT kind,payload_json FROM events ORDER BY id DESC LIMIT 2000)
      WHERE kind IN ('personal_draft_requested','personal_draft_completed')`).all().map(r=>JSON.parse(r.payload_json));
    const expected=rows.some(r=>JSON.parse(r.raw_json).personalDraft)?effectiveProfiles():{};
    // Only timestamps for these three originals. Missing evidence is not a negative.
    const interactions=rows.length?db.prepare(`SELECT prediction_id, at, kind,
      json_extract(payload_json,'$.prediction.responseId') AS responseId,
      json_extract(payload_json,'$.action') AS action, json_extract(payload_json,'$.site') AS site
      FROM (SELECT id, prediction_id, at, kind, payload_json FROM events ORDER BY id DESC LIMIT 2000)
      WHERE prediction_id IN (?,?,?) AND kind IN ('receipt','interaction') ORDER BY id DESC`)
      .all(...[0,1,2].map(i=>rows[i]?.id??null)):[];
    return rows.map(r=>({...auditReceipt(r,expected,events),...returnEvidence(r,interactions)}));
  }finally{db.close();}
}
export function ready(info){
  return info?.state==='recording' && Math.abs(Date.now()-Date.parse(info.at))<=25000 &&
    (info.appVersion===version || ['validated','cached'].includes(info.profileMode)) &&
    info.targets?.length>0 && info.targets.every(t=>t.connected && t.capture?.state==='compatible');
}
async function main([action='status',link]){
  const id=link?chatId(link):null, before=readState();
  if(['enable','disable'].includes(action)&&link)throw Error('Use original or 04 for a named chat');
  const next=action==='status'?before:change(before,action,id);
  if(action!=='status'){
    const info=JSON.parse(fs.readFileSync(path.join(runtime,'status.json'),'utf8'));
    if(next.enabled&&(!ready(info)))throw Error('Need fresh reviewed recorder');
    const temp=settings+'.'+process.pid;
    try{
      fs.writeFileSync(temp,JSON.stringify(next)+'\n',{flag:'wx'});
      const pages=await inPages(c=>attach(c,info.appVersion,next));
      if(next.enabled&&pages.some(r=>r.state!=='active'))throw Error('Sampler unavailable: '+JSON.stringify(pages));
      fs.renameSync(temp,settings);
    }catch(e){
      await inPages(c=>attach(c,info.appVersion,before)).catch(()=>{});
      if(fs.existsSync(temp))fs.unlinkSync(temp);
      throw e;
    }
  }
  const info=JSON.parse(fs.readFileSync(path.join(runtime,'status.json'),'utf8'));
  const pages=await inPages(c=>evaluate(c,statusExpr));
  if(id)for(const page of pages)if(page.last?.threadId!==id)page.last=null;
  const revision=payload(next).revision;
  const installed=pages.every(p=>next.enabled?p.state==='active'&&p.revision===revision:p.state==='native');
  console.log(JSON.stringify({selected:choose(next,id),defaultMode:choose(next),installed,recorderReady:ready(info),appVersion:info.appVersion,delivery:info.targets?.map(t=>t.delivery),trialThread:next.trialThread,expectedRevision:revision,pages,receipts:latest(id)},null,2));
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)await main(process.argv.slice(2));
