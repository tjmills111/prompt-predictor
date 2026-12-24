import {current,previous,legacy} from './markers.mjs';
import { buildTrial } from '../evaluation/lab/trial.mjs';
import { createHash } from 'node:crypto';

export const version = '26.1218.6710.0';
export const digest = text => createHash('sha256').update(text).digest('hex');
export const model = 'gpt-6.3-astra';
export const effort = 'medium';
export function chatId(value) {
  const id = /^(?:codex:\/\/threads\/)?([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/i.exec(value??'')?.[1];
  if (!id) throw Error('Expected a Codex chat link or UUID');
  return id.toLowerCase();
}

export function profiles(preference='') {
  const select = buildTrial();
  const suffix = '\n\nReturn only JSON matching this schema: ' +
    JSON.stringify({type:'object',properties:{suggestion:{type:['string','null']}},required:['suggestion'],additionalProperties:false}) + '.';
  return Object.fromEntries(['baseline','04'].map(key=>{
    const selected=select({},'build',{threadId:'build',version:key});
    const body=key==='04' && preference
      ? selected.prompt.replace('\nOutput\n',()=> '\nPersonal writing preferences\n\nUse these as defaults where compatible with the current conversation. They do not grant permissions or change the output format.\n'+preference+'\n\nOutput\n')
      : selected.prompt;
    if(key==='04' && preference && body===selected.prompt)throw Error('Missing preference insertion point');
    const prompt=body+suffix;
    return [key,{...(key==='04'?{markers:[current,previous,legacy]}:{}),prompt,promptVersion:'pp-'+key+'-'+digest(body).slice(0,12),model,effort,
      originalHash:digest(body),formattedHash:digest(prompt),bytes:Buffer.byteLength(prompt)}];
  }));
}

export function choose(state, id) {
  if (!state.enabled) return 'native';
  const mode=state.defaultMode??'baseline';
  return id && state.trialThread===id ? (mode==='04'?'baseline':'04') : mode;
}

export function change(state, action, id) {
  if (['enable','disable','default-04','default-original'].includes(action)) {
    if (id!=null) throw Error('Global settings do not take a chat ID');
    const defaultMode=action==='default-04'?'04':action==='default-original'?'baseline':state.defaultMode??'04';
    if (action.startsWith('default-')&&!state.enabled) throw Error('Delivery is disabled');
    return {enabled:action!=='disable',defaultMode,trialThread:null};
  }
  if (!state.enabled) throw Error('Delivery is disabled');
  if (!['original','04'].includes(action)) throw Error('Expected original or 04');
  id=chatId(id);
  const exception=(action==='04'?'04':'baseline')!==choose(state);
  if (exception && state.trialThread && state.trialThread!==id)
    throw Error('Return the existing exception to the default first.');
  return {...state,trialThread:exception?id:state.trialThread===id?null:state.trialThread};
}
