import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {profiles,digest} from '../delivery/profile.mjs';
import {effectiveProfiles} from '../delivery/preferences.mjs';
import {assessTarget,messageText} from '../recorder/history.mjs';
import {draftSpans} from '../recorder/store.mjs';
import {report,labels} from './report.mjs';

const currentProfile=profiles()['04'].formattedHash;
// The released pilot.5 and pilot.6 archives share the same formatted 04 request.
export const priorProfile='210f13e620ba20a738915204aad9220ee3b93863461b60a646315fef7ea35c4c';
const pilot8Profile='ddc8229e53b42f386884e243f36390567a90825cfa03752262c76a5deb9de754';
const home=path.join(os.homedir(),'PromptPredictorReviews');
const read=f=>JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/,''));
const save=(f,data)=>fs.writeFileSync(f,JSON.stringify(data,null,2),{flag:'wx'});
const open=f=>new DatabaseSync(f,{readOnly:true});
export function collect(db,history,days,now=new Date(),profile=currentProfile){
  if(!Number.isInteger(days)||days<1||days>366)throw Error('Choose 1 to 366 calendar days');
  const from=new Date(now);
  from.setHours(0,0,0,0);
  from.setDate(from.getDate()-days+1);
  const day=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  const batch={rubric:'practical-fit-v2-proposal',window:'immediate only',profile,
    zone:Intl.DateTimeFormat().resolvedOptions().timeZone,from:day(from),through:day(now),
    cutoff:now.toISOString(),originals:0,excluded:{},cases:[]};
  const skip=key=>batch.excluded[key]=(batch.excluded[key]??0)+1;
  const rows=db.prepare(`SELECT p.*, c.status, c.kind, c.thread_id AS targetThread,
    c.turn_id AS targetTurn,c.item_id AS targetItem,s.text AS actual,s.raw_json AS item_json,
    s.created_at_ms,s.item_id,ctx.chat_model
    FROM predictions p LEFT JOIN comparison_state c ON c.prediction_id=p.id
    LEFT JOIN pairs l ON l.prediction_id=p.id AND l.thread_id=c.thread_id AND l.turn_id=c.turn_id AND l.kind=c.kind
    LEFT JOIN submissions s ON s.thread_id=l.thread_id AND s.turn_id=l.turn_id AND s.item_id=c.item_id
    LEFT JOIN capture_context ctx ON ctx.prediction_id=p.id
    WHERE p.host='local' AND p.first_seen>=? AND p.first_seen<=? ORDER BY p.first_seen,p.id`);
  const source=history?.prepare("SELECT item_json FROM thread_items WHERE thread_id=? AND turn_id=? AND item_type IN ('userMessage','agentMessage') AND coalesce(completed_at_ms,created_at_ms)<=? ORDER BY rollout_ordinal");
  const signals=new Map();
  for(const {id,action} of db.prepare("SELECT DISTINCT prediction_id AS id,json_extract(payload_json,'$.action') AS action FROM events WHERE kind='interaction' AND at BETWEEN ? AND ?").iterate(from.toISOString(),batch.cutoff)){
    if(!signals.has(id))signals.set(id,[]);
    signals.get(id).push(action);
  }
  for(const p of rows.iterate(from.toISOString(),batch.cutoff)){
    batch.originals++;
    const original=JSON.parse(p.raw_json);
    if(original.predictionProfileHash!==profile){skip('other or unknown profile');continue;}
    if(!p.text?.trim()||p.text.trim()==='No useful next message suggested.'){skip('empty result');continue;}
    if(p.status!=='paired'){skip(p.status||'not checked');continue;}
    if(!p.actual?.trim()||!p.item_json||p.created_at_ms>now.getTime()||
       assessTarget([p],p.first_seen).status!=='paired'){skip('missing or ineligible exact target');continue;}
    const limit=Math.min(Date.parse(original.requestedAt??p.first_seen),Date.parse(p.first_seen));
    const context=(source?.all(p.thread_id,p.source_turn_id,limit)??[]).map(r=>JSON.parse(r.item_json));
    const requests=context.filter(x=>x.type==='userMessage').map(messageText).filter(x=>x.trim());
    const answers=context.filter(x=>x.phase==='final_answer'&&x.text?.trim()).map(x=>x.text);
    if(!requests.length||!answers.length){skip('incomplete source context');continue;}
    batch.cases.push({id:p.id,day:day(new Date(p.first_seen)),firstSeen:p.first_seen,
      source:[p.thread_id,p.source_turn_id],target:[p.targetThread,p.targetTurn,p.targetItem],
      sequence:context.filter(x=>x.type==='userMessage'||x.phase==='final_answer').map(x=>x.type),
      link:p.kind,model:p.chat_model??original.parentModel??null,requests,answers,
      suggestion:p.text,actual:p.actual,spans:draftSpans(original,p.actual)??null,
      interactions:signals.get(p.id)??[]});
  }
  return batch;
}

export function freeze(batch,dir=home){
  const key=digest(JSON.stringify(batch));
  fs.mkdirSync(dir,{recursive:true});
  const folder=path.join(dir,randomUUID());
  fs.mkdirSync(folder);
  save(path.join(folder,'cases.json'),batch);
  save(path.join(folder,'ratings.json'),{snapshot:key,
    summary:{finding:'',cases:[],counterexample:'',nextTest:'',limits:''},
    ratings:batch.cases.map(c=>({
    id:c.id,outcome:null,reason:'',usefulness:'unknown',improvement:''}))});
  return {folder,profile:batch.profile,eligible:batch.cases.length,excluded:batch.excluded,originals:batch.originals};
}

export function prepareReview(runtime,days){
  const meta=read(path.join(runtime,'team-install.json'));
  const manifest=fs.readFileSync(path.join(runtime,'app/manifest.json'));
  const prior=['eabc9ae85dddc7e2ec13bb4faca2a6fb40a76f53b4b7bc3f7ba92363e086922e',
    '500fea2297c9248e1fe87f3bfeb18debe5d4df1e77763b3bb3e107df99e5f22a'];
  const pilot8='5aba8da27d161915565beddd4cc104970931369a45cf0939e32ec88ee8ff057c';
  const allowed=[...prior,pilot8,digest(fs.readFileSync(new URL('../manifest.json',import.meta.url)))];
  if(meta.owner!=='prompt-predictor-native'||!allowed.includes(meta.manifest)||digest(manifest)!==meta.manifest)
    throw Error('Expected a matching team installation or pilot.5/6/8');
  const file=path.join(runtime,'capture/records.sqlite3');
  if(!fs.existsSync(file))return {eligible:0,message:'No recorder database yet. Start the installed shortcut and use a local chat first.'};
  const db=open(file);
  let history;
  try{
    const index=path.join(os.homedir(),'.codex/thread_history_1.sqlite');
    if(fs.existsSync(index)){history=open(index);history.exec('BEGIN');}
    db.exec('BEGIN');
    const profile=prior.includes(meta.manifest)?priorProfile:meta.manifest===pilot8?pilot8Profile:
      effectiveProfiles(runtime)['04'].formattedHash;
    const batch=collect(db,history,days,new Date(),profile);
    if(![priorProfile,pilot8Profile,currentProfile].includes(profile))batch.personalizedFrom=currentProfile;
    return freeze(batch);
  }finally{history?.close();db.close();}
}

export function validate(batch,form){
  const known=[currentProfile,priorProfile,pilot8Profile].includes(batch.profile)||
    (batch.personalizedFrom===currentProfile&&/^[0-9a-f]{64}$/.test(batch.profile));
  if(form.snapshot!==digest(JSON.stringify(batch))||!known||form.ratings.length!==batch.cases.length)
    throw Error('Snapshot or case count changed');
  if(batch.cases.length){
    const s=form.summary;
    if(!s||!['finding','limits'].every(k=>typeof s[k]==='string'&&s[k].trim())||
       typeof s.nextTest!=='string'||typeof s.counterexample!=='string'||!Array.isArray(s.cases)||
       !s.cases.length||s.cases.some(n=>!Number.isInteger(n)||n<1||n>batch.cases.length)||
       new Set(s.cases).size!==s.cases.length)
      throw Error('Include the finding, unique supporting case numbers and limits in summary');
  }
  return batch.cases.map((c,i)=>{
    const r=form.ratings[i];
    if(r.id!==c.id||![...labels,'Unassessed'].includes(r.outcome)||!r.reason?.trim()||
       !['unknown','helpful','mixed','unhelpful'].includes(r.usefulness)||typeof r.improvement!=='string')
      throw Error('Check rating and reason for case '+(i+1));
    return {id:c.id,day:c.day,target:c.target,outcome:r.outcome,shown:c.interactions.includes('shown'),
      accepted:c.interactions.includes('accepted'),reason:r.reason,usefulness:r.usefulness,improvement:r.improvement};
  });
}

export function finish(id,dir=home){
  if(!/^[0-9a-f-]{36}$/.test(id))throw Error('Expected review folder ID');
  const folder=path.join(dir,id);
  const batch=read(path.join(folder,'cases.json'));
  const file=path.join(folder,'completed.json');
  const form=read(path.join(folder,'ratings.json'));
  const rows=validate(batch,form);
  const done={profile:batch.profile,zone:batch.zone,cutoff:batch.cutoff,rubric:batch.rubric,window:batch.window,rows,summary:form.summary};
  if(fs.existsSync(file)){
    if(JSON.stringify(read(file))!==JSON.stringify(done))throw Error('Completed review is frozen');
  }else save(file,done);
  const series=[];
  for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
    if(!entry.isDirectory()||!/^[0-9a-f-]{36}$/.test(entry.name))continue;
    const f=path.join(dir,entry.name,'completed.json');
    if(!fs.existsSync(f))continue;
    const previous=read(f);
    if(['profile','zone','rubric','window'].every(k=>previous[k]===done[k])&&previous.cutoff<=done.cutoff)series.push(previous);
  }
  const unique=new Map();
  for(const s of series.sort((a,b)=>a.cutoff.localeCompare(b.cutoff)))
    for(const r of s.rows)if(r.outcome!=='Unassessed'&&!unique.has(r.id))unique.set(r.id,r);
  const output=path.join(folder,'report.html');
  if(!fs.existsSync(output))fs.writeFileSync(output,report(batch,rows,[...unique.values()],form.summary),{flag:'wx'});
  return output;
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)console.log(finish(process.argv[2]));
