import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {zstdDecompressSync} from 'node:zlib';
import {DatabaseSync} from 'node:sqlite';
import {profiles, version, digest} from '../delivery/profile.mjs';
import {configured,savePreferences,readNote} from '../delivery/preferences.mjs';
import {latest} from '../delivery/control.mjs';
import {prepareReview} from '../review/review.mjs';
import {inspectPackage} from '../recorder/update-profile.mjs';
import {recorderProcessAlive} from '../recorder/status.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const fingerprint=base=>digest(fs.readFileSync(path.join(base,'manifest.json')));
const owner='prompt-predictor-native';

export function verify(base){
  const m=read(path.join(base,'manifest.json'));
  if(m.owner!==owner || m.appVersion!==version) throw Error('Unrecognized package');
  for(const [name,sum] of Object.entries(m.files)){
    if(!/^[a-zA-Z0-9._/-]+$/.test(name)||name.startsWith('/')||name.split('/').some(x=>!x||x==='..'||x==='.'))
      throw Error('Unsafe package path');
    const file=path.join(base,name);
    if(!fs.realpathSync(file).startsWith(fs.realpathSync(base)+path.sep) ||
       digest(fs.readFileSync(file))!==sum) throw Error('Package mismatch at '+name);
  }
  const p=profiles();
  for(const [key,name] of [['04','delivery/04.txt'],['baseline','prompt.txt']])
    if(p[key].originalHash!==m.prompts[name])throw Error('Unexpected prompt '+key);
  return m;
}

export function inspectApp(base,location,installed){
  const m=verify(base);
  if(typeof zstdDecompressSync!=='function'||!DatabaseSync||!globalThis.WebSocket)
    throw Error('Bundled runtime lacks required features');
  const baseline=read(path.join(base,'recorder/capture-profile.json'));
  const scripts=inspectPackage(path.join(location,'app/resources/webview.asar'),baseline);
  if(installed===m.appVersion && Object.entries(scripts).some(([name,v])=>
    name!==v.name||baseline.scripts[name].sha256!==v.sha256))throw Error('Unexpected app package');
  return {build:installed,reviewed:m.appVersion,release:m.release,profile:profiles()['04'].promptVersion};
}

export function state(base,home){
  if(!fs.existsSync(home))return 'fresh';
  const meta=path.join(home,'team-install.json');
  if(!fs.existsSync(meta))throw Error('Existing predictor data with no team installation record. Setup stopped to protect it. Keep the folder and ask whoever set up the previous predictor for help.');
  const record=read(meta);
  const app=path.join(home,'app');
  if(record.owner===owner && ['v0.2.0-pilot.5','v0.2.0-pilot.6','v0.2.0-pilot.8'].includes(record.release) &&
     record.manifest!==fingerprint(base) && record.manifest===fingerprint(app) && !fs.existsSync(path.join(home,'removed'))){
    throw Error('Already installed: '+record.release+'. Keep the existing Start shortcut. Use this folder for Review only. Ask Codex to check status using the original installer. No upgrade performed.');
  }
  if(record.owner!==owner||record.manifest!==fingerprint(base)||record.manifest!==fingerprint(app))
    throw Error('Different or incomplete installation. Preserve it and use its original package.');
  verify(app);
  if(fs.existsSync(path.join(home,'removed')))return 'removed';
  const selection=read(path.join(home,'capture/personal-drafts.json'));
  if(typeof selection.enabled!=='boolean')throw Error('Invalid retained selection');
  const file=path.join(home,'settings.json');
  if(fs.existsSync(file)){
    if(!/^[a-f0-9]{64}$/.test(read(file).account_sha256))throw Error('Invalid account binding');
  }else if(!fs.existsSync(path.join(home,'enroll-once')))throw Error('Missing account binding');
  return 'installed';
}

export function prepare(base,home){
  const m=verify(base);
  const prior=state(base,home);
  if(prior==='installed')return prior;
  if(prior!=='fresh')throw Error('Prior installation removed. Retained history cannot be replaced.');
  const stage=home+'.staging-'+randomUUID();
  fs.mkdirSync(stage);
  const dest=path.join(stage,'app');
  for(const name of [...Object.keys(m.files),'manifest.json']){
    const target=path.join(dest,name);
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.copyFileSync(path.join(base,name),target,fs.constants.COPYFILE_EXCL);
  }
  verify(dest);
  fs.mkdirSync(path.join(stage,'capture'));
  fs.writeFileSync(path.join(stage,'capture/personal-drafts.json'),JSON.stringify({enabled:true,defaultMode:'04',trialThread:null}));
  fs.writeFileSync(path.join(stage,'enroll-once'),'First eligible signed-in account only');
  fs.writeFileSync(path.join(stage,'team-install.json'),JSON.stringify({owner,manifest:fingerprint(base),release:m.release}));
  if(fs.existsSync(home))throw Error('Concurrent installation detected');
  fs.renameSync(stage,home);
  return state(base,home);
}

export function summarize(info,alive,expected=profiles()['04'].promptVersion,since=0){
  const attached=!!(alive && info.state==='recording' && Math.abs(Date.now()-Date.parse(info.at))<25000 &&
    info.targets?.length && info.targets.every(t=>t.connected&&t.capture?.state==='compatible'));
  const active=attached && info.targets.every(t=>t.delivery?.state==='active'&&!t.delivery.problem);
  return {attached,active,delivery:info.targets?.map(t=>t.delivery?.problem||t.delivery?.state),
    received04:!!(active&&info.targets.some(t=>t.delivery.lastReceipt?.version===expected &&
      Date.parse(t.delivery.lastReceipt.at)>=Math.max(since,Date.parse(info.startedAt))))};
}

function main([action,location,installed,days]){
  const home=path.join(os.homedir(),'AppData/Local/GreyPredictionComposer');
  if(path.resolve(process.env.LOCALAPPDATA).toLowerCase()!==path.dirname(home).toLowerCase())
    throw Error('Use native Windows with default local application data');
  if(action==='Review'){
    verify(root);
    const review=prepareReview(home,Number(days));
    console.log(JSON.stringify({installation:'review only',review}));
    return;
  }
  const before=state(root,home);
  const note=path.join(os.homedir(),'PromptPredictorPreferences.md');
  if(['ApplyPreferences','ResetPreferences'].includes(action)){
    if(before!=='installed')throw Error('Requires a matching active installation');
    verify(root);
    const file=action==='ApplyPreferences'?note:null;
    const configuredVersion=savePreferences(home,file);
    console.log(JSON.stringify({installation:before,configuredVersion,personalized:!!file,
      nextStep:'Fully quit including the tray, reopen with the dedicated shortcut and verify a new prediction.'}));
    return;
  }
  const info=['Remove','Status'].includes(action)?{build:installed}:inspectApp(root,location,installed);
  if(action==='Install') info.installation=prepare(root,home);
  else info.installation=before;
  if(action==='VerifyLaunch'){
    if(before!=='installed'||path.relative(path.join(home,'app'),root))throw Error('Use the installed shortcut');
    return;
  }
  if(action==='Remove'){
    if(before!=='installed')throw Error('No active installation');
    const lock=path.join(home,'capture/recorder.lock');
    if(fs.existsSync(lock)&&recorderProcessAlive(read(lock)))throw Error('Wait for recorder shutdown, then retry');
    fs.writeFileSync(path.join(home,'removed'),new Date().toISOString(),{flag:'wx'});
    info.installation='removed';
  }
  if(action==='Status' && before==='installed'){
    const file=path.join(home,'capture/status.json');
    const s=fs.existsSync(file)?read(file):{};
    const prefs=configured(home);
    if(prefs.text){
      try{info.draftMatchesApplied=readNote(note)===prefs.text;}
      catch{info.draftMatchesApplied=false;}
    }
    const expected=profiles(prefs.text)['04'].promptVersion;
    const since=Date.parse(prefs.changedAt)||0;
    Object.assign(info,{release:read(path.join(home,'team-install.json')).release,
      sharedVersion:profiles()['04'].promptVersion,configuredVersion:expected,
      personalized:!!prefs.text,changedAt:prefs.changedAt},summarize(s,recorderProcessAlive(s),expected,since));
    info.linked04=info.received04&&latest().some(row=>row.linked&&
      row.version===expected&&Date.parse(row.at)>=Math.max(since,Date.parse(s.startedAt)));
    info.nextStep=!info.attached?'Save work, quit ChatGPT fully from the tray and open ChatGPT with Prompt Predictor from Start. If this persists, report the build and delivery state.':
      !info.active?'Check delivery state, account eligibility and app compatibility. Do not reinstall.':
      !info.linked04?'No recent verified 04 receipt yet. Use an ordinary local chat, then check again.':
      'A recent delivery was verified. Confirm a marked draft actually appeared.';
  }
  console.log(JSON.stringify(info));
}
if(process.argv[1]&&path.relative(process.argv[1],fileURLToPath(import.meta.url))===''){
  try{main(process.argv.slice(2));}
  catch(error){console.log(JSON.stringify({error:error.message}));process.exitCode=1;}
}
