import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {profiles} from './profile.mjs';

const runtime=path.join(os.homedir(),'AppData/Local/GreyPredictionComposer');
const active=home=>path.join(home,'preferences.json');
function check(text){
  if(typeof text!=='string'||!text.trim()||Buffer.byteLength(text)>1024||
     /[\x00-\x08\x0b-\x1f\x7f]|Return only JSON matching this schema:|\[AI draft\]|\[End Prompt Predictor draft/i.test(text))
    throw Error('Use 1–1024 UTF-8 bytes of plain preference text without control characters, schema or markers.');
  return text;
}

export function configured(home=runtime){
  if(!fs.existsSync(active(home)))return {text:'',changedAt:null};
  let saved;
  try{saved=JSON.parse(fs.readFileSync(active(home),'utf8'));}
  catch{throw Error('Cannot read preferences. Use ResetPreferences to return to defaults.');}
  if(saved.text!=='')check(saved.text);
  if(!Number.isFinite(Date.parse(saved.changedAt)))throw Error('Invalid preferences date. Use ResetPreferences.');
  return saved;
}

export function effectiveProfiles(home=runtime){
  return profiles(configured(home).text);
}

// Called only after the installed package and ownership have been checked.
export function readNote(source){
  const stat=fs.lstatSync(source);
  if(!stat.isFile()||stat.size>4096)throw Error('Expected a short regular preferences file');
  const bytes=fs.readFileSync(source);
  return check(new TextDecoder('utf-8',{fatal:true}).decode(bytes).replace(/\r\n/g,'\n').trim());
}

export function savePreferences(home,source){
  const text=source?readNote(source):'';
  const candidate=profiles(text)['04'];
  const temp=active(home)+'.'+randomUUID();
  fs.writeFileSync(temp,JSON.stringify({text,changedAt:new Date().toISOString()}),{flag:'wx'});
  fs.renameSync(temp,active(home));
  return candidate.promptVersion;
}
