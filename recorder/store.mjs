import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { TranscriptHistory, messageOrigin } from './history.mjs';
import { syncHistory } from './history-sync.mjs';

export function nativeKey(p) {
  return p?.responseId ? `response:${p.responseId}` : p?.predictionThreadId && p?.predictionTurnId ? `turn:${p.predictionThreadId}:${p.predictionTurnId}` : null;
}

// Only attribute spans when the selected saved item has unambiguous boundaries.
// Preserve raw text and edits even when the editor normalizes line breaks.
export function draftSpans(original,submitted){
  const {formatting:f,text}=original;
  if(!f?.body||![1,2,3].includes(f.version))return;
  const {open,close}=f.version===1?{open:'[AI draft]',close:'[End AI draft]'}:f;
  if(!open||!close||!text.startsWith('\n'+open+' ')||!text.endsWith('\n\n'+close+'\n\n'))
    return {status:'ambiguous'};
  const start=submitted.indexOf(open),end=submitted.indexOf(close);
  if(start<0||end<start||start!==submitted.lastIndexOf(open)||end!==submitted.lastIndexOf(close))
    return {status:'ambiguous'};
  const inside=submitted.slice(start+open.length,end).trim();
  const normalize=s=>s.replace(/\r?\n(?:\r?\n)*/g,'\n');
  const status=submitted.includes(text.trim())?'intact':
    normalize(inside)===normalize(f.body)?'spacing-only':'changed';
  return {status,before:submitted.slice(0,start),inside,after:submitted.slice(end+close.length)};
}

export class Store {
  constructor(file) {
    this.rollouts = new TranscriptHistory();
    fs.mkdirSync(path.dirname(file), {recursive:true});
    this.db = new DatabaseSync(file);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS transport_receipts(key TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS predictions(id TEXT PRIMARY KEY,native_key TEXT,host TEXT,thread_id TEXT,source_turn_id TEXT,text TEXT,raw_json TEXT NOT NULL,first_seen TEXT NOT NULL,last_seen TEXT NOT NULL,sightings INTEGER NOT NULL DEFAULT 1);
      CREATE UNIQUE INDEX IF NOT EXISTS prediction_identity ON predictions(host,thread_id,source_turn_id,native_key) WHERE native_key IS NOT NULL;
      CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY,at TEXT NOT NULL,kind TEXT NOT NULL,prediction_id TEXT,payload_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS submissions(thread_id TEXT,turn_id TEXT,item_id TEXT,text TEXT NOT NULL,raw_json TEXT NOT NULL,created_at_ms INTEGER,ordinal INTEGER,PRIMARY KEY(thread_id,turn_id,item_id));
      CREATE TABLE IF NOT EXISTS pairs(prediction_id TEXT,thread_id TEXT,turn_id TEXT,kind TEXT,PRIMARY KEY(prediction_id,thread_id,turn_id,kind));
      CREATE TABLE IF NOT EXISTS comparison_state(prediction_id TEXT PRIMARY KEY,status TEXT NOT NULL,reason TEXT,thread_id TEXT,turn_id TEXT,item_id TEXT,kind TEXT,origin TEXT,provenance_json TEXT,checked_at TEXT NOT NULL);`);
    this.db.exec('CREATE TABLE IF NOT EXISTS capture_context(prediction_id TEXT PRIMARY KEY,chat_model TEXT NOT NULL)');
    this.db.exec('CREATE TABLE IF NOT EXISTS pending_capture(prediction_id TEXT PRIMARY KEY)');
    this.db.exec('CREATE TABLE IF NOT EXISTS continuation_evidence(prediction_id TEXT PRIMARY KEY,source_json TEXT NOT NULL,target_json TEXT NOT NULL,observed_at TEXT NOT NULL)');
    this.db.exec('CREATE TABLE IF NOT EXISTS continuation_observations(prediction_id TEXT NOT NULL,item_id TEXT NOT NULL,target_json TEXT NOT NULL,observed_at TEXT NOT NULL,PRIMARY KEY(prediction_id,item_id))');
    this.db.prepare('INSERT OR IGNORE INTO meta VALUES (?,?)').run('created_at',new Date().toISOString());
  }
  event(kind,data={},predictionId=null,at=new Date().toISOString()) {
    this.db.prepare('INSERT INTO events(at,kind,prediction_id,payload_json) VALUES(?,?,?,?)').run(at,kind,predictionId,JSON.stringify(data));
  }
  // Keep the original diagnostic JSON intact for historical comparisons.
  diagnostic(data,at,transportKey) {
    return this.recordOnce(transportKey,()=>{
      this.event('personal_draft_'+data.kind,data,null,at);
      return true;
    });
  }
  recordOnce(transportKey,write) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if(transportKey) {
        const inserted=this.db.prepare('INSERT OR IGNORE INTO transport_receipts VALUES(?)').run(transportKey);
        if(!inserted.changes){this.db.exec('COMMIT');return null;}
      }
      const result=write();
      this.db.exec('COMMIT'); return result;
    } catch(e) {this.db.exec('ROLLBACK');throw e;}
  }
  ingest(data,at=new Date().toISOString()) {
    return this.recordOnce(data.transportKey,()=>{
      const p=data.prediction, nk=nativeKey(p); let row;
      if (data.kind==='receipt' && p) {
        const host=p.hostKind==='cloud'?'cloud':data.target?.hostId??p.hostKind??'unknown';
        const thread=data.target?.threadId??p.sourceThreadId??null;
        const source=p.sourceTurnId??data.target?.latestTurnId??null;
        row=nk?this.db.prepare('SELECT * FROM predictions WHERE native_key=? AND host=? AND thread_id IS ? AND source_turn_id IS ?').get(nk,host,thread,source):null;
        if(row) {
          this.db.prepare('UPDATE predictions SET last_seen=?,sightings=sightings+1 WHERE id=?').run(at,row.id);
          if(row.text !== (p.text??null)) this.event('identity_text_conflict',data,row.id,at);
        } else {
          row={id:randomUUID()};
          this.db.prepare('INSERT INTO predictions(id,native_key,host,thread_id,source_turn_id,text,raw_json,first_seen,last_seen) VALUES(?,?,?,?,?,?,?,?,?)').run(row.id,nk,host,thread,source,p.text??null,JSON.stringify(p),at,at);
        }
      } else if(nk) {
        const candidates=this.db.prepare('SELECT * FROM predictions WHERE native_key=?').all(nk).filter(x=>!data.threadId || x.thread_id===data.threadId);
        if(candidates.length===1) row=candidates[0];
      }
      if (row && ['receipt','submission'].includes(data.kind)) {
        this.pendingStamps?.delete(row.id);
        this.db.prepare("INSERT OR IGNORE INTO pending_capture SELECT id FROM predictions WHERE id=? AND host='local' AND thread_id IS NOT NULL AND source_turn_id IS NOT NULL").run(row.id);
      }
      this.event(data.kind,data,row?.id??null,at);
      if(data.kind==='submission' && row && data.threadId && data.submittedTurnId) {
        this.db.prepare('INSERT OR IGNORE INTO pairs VALUES(?,?,?,?)').run(row.id,data.threadId,data.submittedTurnId,'native');
      }
      return row?.id;
    });
  }
  syncPending(file) {
    const result = syncHistory(this, file, true);
    // Skipping unchanged transcripts does not mean the queue is empty.
    result.pending = this.db.prepare('SELECT count(*) AS n FROM pending_capture').get().n;
    return result;
  }
  syncHistory(file) { return syncHistory(this, file); }
  unsupportedHosts(){return this.db.prepare("SELECT DISTINCT host FROM predictions WHERE host<>'local'").all().map(r=>r.host);}
  summary() {
    const count=t=>this.db.prepare(`SELECT count(*) n FROM ${t}`).get().n;
    return {predictions:count('predictions'),events:count('events'),submissions:count('submissions'),pairs:count('pairs'),comparisonStates:Object.fromEntries(this.db.prepare('SELECT status,count(*) n FROM comparison_state GROUP BY status').all().map(r=>[r.status,r.n])),lastReceipt:this.db.prepare("SELECT at FROM events WHERE kind='receipt' ORDER BY id DESC LIMIT 1").get()?.at??null,pendingNativePairs:this.db.prepare("SELECT count(*) n FROM pairs p WHERE kind='native' AND NOT EXISTS(SELECT 1 FROM submissions s WHERE s.thread_id=p.thread_id AND s.turn_id=p.turn_id)").get().n};
  }
  export() {
    return this.db.prepare('SELECT p.*,c.chat_model FROM predictions p LEFT JOIN capture_context c ON p.id=c.prediction_id ORDER BY p.first_seen').all().map(p=>{
      const pairing=this.db.prepare('SELECT * FROM comparison_state WHERE prediction_id=?').get(p.id) ?? {status:'not_checked'};
      const hasSuggestion=typeof p.text==='string'&&p.text.trim().length>0&&p.text.trim()!=='No useful next message suggested.';
      const comparisons=this.db.prepare('SELECT p.kind,s.* FROM pairs p LEFT JOIN submissions s ON s.thread_id=p.thread_id AND s.turn_id=p.turn_id WHERE p.prediction_id=?').all(p.id).map(s=>({...s,origin:s.raw_json?messageOrigin(JSON.parse(s.raw_json)):null,eligible:hasSuggestion&&pairing.status==='paired'&&s.kind===pairing.kind&&s.thread_id===pairing.thread_id&&s.turn_id===pairing.turn_id&&s.item_id===pairing.item_id,exactMatch:s.text==null?null:s.text===p.text,terminalNewlineOnly:typeof s.text==="string" && typeof p.text==="string" && (s.text===p.text+"\n" || s.text===p.text+"\r\n")}));
      const laterObservations=this.db.prepare('SELECT target_json,observed_at FROM continuation_observations WHERE prediction_id=?').all(p.id).map(r=>({target:JSON.parse(r.target_json),observedAt:r.observed_at,kind:'later_history_revision'}));
      const original=JSON.parse(p.raw_json);
      if(original.formatting?.body && hasSuggestion){
        for(const c of comparisons)if(c.eligible)c.draftSpans=draftSpans(original,c.text);
      }
      const review={chatModel:p.chat_model??original.parentModel??null,predictorModel:original.model??null,promptVersion:original.promptVersion??null,profile:original.predictionProfileHash??null};
      return {...p,original,review,hasSuggestion,pairing,comparisons,laterObservations};
    });
  }
  close(){this.db.close();}
}
