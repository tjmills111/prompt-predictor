import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {choose,change,profiles,chatId,digest} from './profile.mjs';
import {install} from './sampler.mjs';
import {policyDecision} from './policy.mjs';
import {attach,auditReceipt,ready,parseSelection,returnEvidence} from './control.mjs';
const id='aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', other='11111111-2222-3333-4444-555555555555';
const enabled=change({},'enable');
const baseline=change(enabled,'default-original');
test('04 default, legacy migration, one exception and global rollback',()=>{
  const legacy=parseSelection({enabled:true,trialThread:id});
  assert.equal(choose(legacy,other),'baseline');
  assert.equal(choose(legacy,id),'04');
  const all=change(legacy,'default-04');
  assert.deepEqual(all,enabled);
  assert.deepEqual(parseSelection(JSON.parse(JSON.stringify(all))),all);
  assert.equal(choose(all,id),'04');
  assert.equal(choose(all,other),'04');
  const exception=change(all,'original',id);
  assert.equal(choose(exception,id),'baseline');
  assert.equal(choose(exception,other),'04');
  assert.deepEqual(change(exception,'04',id),all);
  assert.deepEqual(change(exception,'default-original'),baseline);
  assert.equal(choose(change(change(baseline,'disable'),'enable'),id),'baseline');
  assert.throws(()=>change(all,'default-original',id));
  assert.throws(()=>change(all,'original'));
  assert.throws(()=>parseSelection({enabled:true,defaultMode:'unknown'}));
});
test('corrupt saved settings cannot masquerade as an intentional opt-out',()=>{
  for(const value of [{},{enabled:'false'},{enabled:true,trialThread:''},null])
    assert.throws(()=>parseSelection(value));
  assert.deepEqual(parseSelection({enabled:false}),{enabled:false,defaultMode:'baseline',trialThread:null});
  assert.deepEqual(parseSelection(baseline),baseline);
});
test('per-chat opt-in, explicit rollback and malformed targets',()=>{
  const trial=change(baseline,'04','codex://threads/'+id);
  assert.equal(choose(trial,id),'04');
  assert.equal(choose(trial,other),'baseline');
  assert.throws(()=>change(trial,'04',other));
  assert.equal(choose(change(trial,'original',id),id),'baseline');
  assert.equal(choose(change(trial,'disable'),id),'native');
  assert.throws(()=>chatId(''));
  assert.throws(()=>chatId('https://example.com/'+id));
});
const markedText='\n[AI draft] test\n\n[End Prompt Predictor draft — Automatic context. Predictor drafted this from the preceding conversation without seeing any comments the user adds. The user may have read all, some or none of it. Interpret the message in the context of the evolving conversation and exercise independent judgment in advancing what the user is reaching for.]\n\n';
const previousText='\n[AI-generated draft from Prompt Predictor] test\n\n[End Prompt Predictor draft — Automatic context. Sending a draft can authorize work and delegate substantial judgment without implying personal endorsement of every premise. Read the whole message together, including any accompanying comments. Evaluate the ideas on their merits and act decisively within the scope of the request.]\n\n';
test('retiring the one-chat formatting setting preserves selection',()=>{
  assert.deepEqual(parseSelection({...enabled,formatThread:id}),enabled);
});
test('unreviewed updates do not access the renderer',async()=>{
  assert.deepEqual(await attach(null,'unknown',baseline),{state:'unreviewed'});
});
test('original prompt survives handoff, duplicates coalesce, 04 is isolated, shutdown restores native',async()=>{
  const calls=[],replies=new Set(),scope={},listeners=new Set(),log=[];
  const native={isEnabledByRemoteConfig:async()=>true,requestUserMessagePrediction:()=> 'native'};
  const services={appServer:{},cumberbatch:native,settings:{subscribe:async(_,cb)=>cb({effective:true})},
    statsigEvaluations:{subscribe:async cb=>cb({hasEvaluations:true,userId:'u',accountId:'a',sdkKey:'k'})},
    httpFetch:{fetch:async()=>({response:{ok:true,json:async()=>({is_enabled:true,prompt_with_schema:'unwanted',live_sample_rate:0,catch_up_sample_rate:0})}})}};
  const client={loadingStatus:'Ready',getContext:()=>({user:{userID:'u',customIDs:{account_id:'a'}}}),getDynamicConfig:()=>({details:{reason:'test:Recognized'},value:{abl:['blocked']}})};
  scope.__STATSIG__={instances:{k:client}};
  const window={addEventListener:(_,f)=>listeners.add(f),removeEventListener:(_,f)=>listeners.delete(f)};
  let hold,serverError;
  const send=async(_, {request:{id,method,params}})=>{
    let result;
    if(method==='thread/read')result={thread:{id:params.threadId,modelProvider:'openai',reasoningEffort:'medium'}};
    else{
      assert.equal(method,'thread/sample');calls.push(params);
      if(hold)await hold();
      const error=serverError?.(params);
      if(error){
        for(const receive of replies)receive({message:{id,error}});
        return;
      }
      result={sourceTurnId:params.expectedTurnId,responseId:'fixture',text:JSON.stringify({suggestion:params.expectedTurnId==='blank'?null:
        params.expectedTurnId==='spaces'?'  \n ':params.expectedTurnId==='empty'?'':params.expectedTurnId==='previous'?previousText:params.expectedTurnId==='wrapped'?markedText:params.expectedTurnId==='marked'?' [AI draft] test [End AI draft] ':'test'})};
    }
    for(const receive of replies)receive({message:{id,result}});
  };
  const w=k=>({J3me:{appServices:services},iQ1J:{O:{subscribe:(_,f)=>{replies.add(f);return ()=>replies.delete(f)}}},
    nQsk:{P:x=>x},ZG9f:{A:class {constructor(cb){return cb}}},YT6X:{Y:send}}[k]);
  const url='app://-/index.html',document={scripts:[{src:new URL('./assets/348410.16b721b2ab.js',url).href}]};
  const run=Function('globalThis','window','crypto','document','location','loaderStub','console',
    'return ('+String(install).replace('(await import(loader)).__webpack_require__','loaderStub')+')')(scope,window,webcrypto,document,{href:url},w,{info:(_,s)=>log.push(JSON.parse(s))});
  const apply=state=>run({...state,engine:state.defaultMode,account:digest("a"),bindings:{},prompts:profiles(),revision:JSON.stringify(state)},choose,policyDecision);
  const request=(threadId,turn='t',generationTrigger='live')=>services.cumberbatch.requestUserMessagePrediction({hostId:'local',threadId,latestTurnId:turn,generationTrigger});
  const enrolled=await run({enabled:true,bindOnly:true,bindings:{}},choose,policyDecision);
  assert.deepEqual(enrolled,{state:'bound',account:digest('a')});
  assert.equal(services.cumberbatch,native);
  assert.equal(listeners.size,0);
  assert.equal(replies.size,0);
  const script=document.scripts[0].src;
  const attempt=async()=>run({...baseline,account:digest('a'),bindings:{J3me:digest(String(w.m.J3me))},
    prompts:profiles(),engine:baseline.defaultMode,revision:'test'},choose,policyDecision);
  w.m={J3me:function servicesFixture(){}};
  document.scripts=[{src:'https://example.org/assets/348410.123.js'}];
  assert.equal((await attempt()).state,'missing_loader');
  document.scripts=[{src:script},{src:script}];
  assert.equal((await attempt()).state,'ambiguous_loader');
  document.scripts=[{src:'app://-/assets/348410.aabbcc1234.js'}];
  const changed=await run({...baseline,bindings:{J3me:digest('different')}},choose,policyDecision);
  assert.equal(changed.state,'changed_binding');assert.equal(services.cumberbatch,native);
  assert.equal((await attempt()).state,'active');
  await apply(baseline);
  const first=await Promise.all([request(id),request(id)]);
  assert.equal(calls.length,1);assert.equal(first[0].text,'test');
  assert.equal(first[0].reasoningEffort,null);
  const row={thread_id:id,source_turn_id:'t',raw_json:JSON.stringify(first[0])};
  const verified=auditReceipt(row,profiles(),log);
  assert.equal(verified.linked,true);
  assert.equal(verified.reported,null);
  assert.equal(verified.reportedModel,null);
  for(const patch of [{model:'other'},{configuredReasoningEffort:'high'},{reasoningEffort:'low'},
      {personalDraft:{...first[0].personalDraft,model:'other'}},
      {personalDraft:{...first[0].personalDraft,requestedEffort:'high'}}]){
    const result=auditReceipt({...row,raw_json:JSON.stringify({...first[0],...patch})},profiles(),log);
    assert.equal(result.hashMatches,true);
    assert.equal(result.settingsMatch,false);
    assert.equal(result.linked,false);
  }
  for(const patch of [{reportedModel:'other'},{reportedEffort:'high'}]){
    assert.equal(auditReceipt(row,profiles(),log.map(e=>e.kind==='completed'?{...e,...patch}:e)).linked,false);
  }
  assert.equal(auditReceipt({...row,thread_id:other},profiles(),log).linked,false);
  assert.equal(auditReceipt({...row,source_turn_id:'stale'},profiles(),log).linked,false);
  assert.equal(auditReceipt(row,profiles(),log.filter(e=>e.kind!=='completed')).linked,false);
  assert.equal(auditReceipt(row,profiles(),log.map(e=>({...e,responseId:'other'}))).linked,false);
  const trial=change(baseline,'04',id);
  await apply(trial);
  await request(id);await request(other);
  await apply(change(trial,'original',id));await request(id);
  assert.deepEqual(calls.map(c=>digest(c.prompt)),['baseline','04','baseline','baseline'].map(k=>profiles()[k].formattedHash));
  for(const c of calls){assert.equal(c.effort,'medium');assert.equal(c.model,'gpt-6.3-astra');assert.equal(c.disableMcp,true);}
  // Even zero remote sampling fractions should not randomly drop personal requests.
  // A return while generating or after completion should reuse the same result.
  await apply(trial);
  for(const thread of [id,other]){
    const initial=calls.length;
    const [one,two]=await Promise.all([request(thread,'return','catch_up'),request(thread,'return','catch_up')]);
    assert.equal(one?.text,thread===id?markedText:'test');
    assert.equal(one.promptVersion,profiles()[thread===id?'04':'baseline'].promptVersion);
    assert.equal(one,two);
    assert.equal(await request(thread,'return','catch_up'),one);
    assert.equal(calls.at(-1).responsesapiClientMetadata.prediction_trigger,'catch_up');
    assert.equal(calls.length,initial+1);
    const live=await request(thread,'fresh');
    assert.equal(live?.text,thread===id?markedText:'test');
    assert.equal(await request(thread,'fresh','catch_up'),live);
    assert.equal(calls.length,initial+2);
  }
  await apply(baseline);
  for(const listener of listeners)listener({data:{hostId:'local',type:'mcp-notification',method:'turn/moderationMetadata',params:{threadId:id,turnId:'restricted',metadata:{generation:{group:{outputs:[{results:[{labels:['blocked']}]}]}}}}}});
  assert.equal(await request(id,'restricted'),null);
  let release,entered;
  const started=new Promise(resolve=>{entered=resolve});
  hold=()=>new Promise(resolve=>{release=resolve;entered()});
  const pending=request(other,'pending');
  await started;
  const midReturn=request(other,'pending','catch_up');
  await apply(trial);release();
  assert.equal(await pending,await midReturn);
  assert.equal((await pending)?.text,'test','other chats must keep in-flight drafts');
  hold=null;
  await apply(enabled);
  for(const chat of [id,other]){
    const result=await request(chat,'global','catch_up');
    assert.equal(result.promptVersion,profiles()['04'].promptVersion);
  }
  await apply(baseline);
  assert.equal((await request(id,'global','catch_up')).promptVersion,profiles().baseline.promptVersion);
  await apply(trial);
  const previous=calls.length;
  let failures=1;
  hold=()=>{if(failures-->0)throw Error('temporary');};
  assert.equal(await request(id,'transient'),null);
  assert.equal(await request(id,'transient'),null);
  assert.equal(calls.length,previous+1);
  const returned=await Promise.all([request(id,'transient','catch_up'),request(id,'transient','catch_up')]);
  assert.equal(returned[0]?.text,markedText);
  assert.equal(returned[1],returned[0]);
  assert.equal(calls.length,previous+2);
  failures=10;
  await assert.rejects(request(id,'twice','catch_up'),/unavailable/);
  for(let j=0;j<4;j++)assert.equal(await request(id,'twice','catch_up'),null);
  assert.equal(calls.length,previous+4);
  hold=null;
  const blank=await request(id,'blank');
  assert.equal(blank.text,'No useful next message suggested.');
  assert.equal(log.find(e=>e.kind==='completed'&&e.sourceTurnId==='blank').hasSuggestion,false);
  assert.equal(await request(id,'blank','catch_up'),blank);
  assert.equal(calls.length,previous+5);
  const completed=await request(id,'completed');
  assert.equal(completed.text,markedText);
  for(const turn of ['spaces','empty']){
    assert.equal((await request(id,turn)).text,blank.text);
    assert.equal(log.find(e=>e.kind==='completed'&&e.sourceTurnId===turn).hasSuggestion,false);
  }
  for(const f of listeners)f({data:{type:'mcp-notification',hostId:'local',method:'turn/started',params:{threadId:id,turn:{id:'next'}}}});
  const stale=request(id,'completed','catch_up');
  assert.equal(typeof stale.then,'function');
  assert.equal(await stale,null);
  assert.equal(calls.length,previous+8);
  await apply(change(trial,'disable'));
  assert.equal(services.cumberbatch,native);assert.equal(listeners.size,0);assert.equal(replies.size,0);
  await apply(enabled);
  const marked=await request(id,'marked');
  assert.equal(marked.text,markedText);
  assert.equal(marked.formatting.generated,' [AI draft] test [End AI draft] ');
  assert.equal(marked.predictionProfileHash,profiles()['04'].formattedHash);
  assert.equal(calls.at(-1).prompt,profiles()['04'].prompt);
  assert.equal((await request(id,'bare')).text,marked.text);
  const wrapped=await request(id,'wrapped');
  assert.equal(wrapped.text,markedText);
  assert.equal(wrapped.formatting.version,3);
  assert.equal((await request(id,'previous')).text,markedText);
  assert.equal(wrapped.formatting.body,'test');
  assert.equal((await request(id,'blank')).text,blank.text);
  assert.equal((await request(other,'plain')).text,markedText);
  await apply(change(enabled,'original',id));
  assert.equal((await request(id,'bare')).text,'test');
  const custom=profiles('Give me one concrete example.');
  await run({...enabled,engine:'custom',account:digest('a'),bindings:{},prompts:custom},choose,policyDecision);
  const tailored=await request(id,'personalized');
  assert.equal(calls.at(-1).prompt,custom['04'].prompt);
  assert.ok(calls.at(-1).prompt.includes('Give me one concrete example.'));
  assert.equal(tailored.predictionProfileHash,custom['04'].formattedHash);
  assert.equal(tailored.promptVersion,custom['04'].promptVersion);
  const prompts=profiles();
  prompts.baseline.prompt+=' drift';
  await run({...baseline,engine:'drift',account:digest('a'),bindings:{},prompts},choose,policyDecision);
  const count=calls.length;
  assert.equal(await request(id,'corrupted'),null);
  assert.equal(log.at(-1).kind,'prompt_hash_mismatch');
  assert.equal(calls.length,count);
  await run({...baseline,engine:'account',account:digest('other'),bindings:{},prompts},choose,policyDecision);
  assert.equal(await request(id,'different-account'),'native');
  assert.equal(log.at(-1).kind,'native_fallback');
  await apply(enabled);
  // A view stops waiting, but its catch-up job can finish while another chat advances.
  const turnStarted=(threadId,turn)=>listeners.forEach(f=>f({data:{type:'mcp-notification',
    hostId:'local',method:'turn/started',params:{threadId,turn:{id:turn}}}}));
  const timeout={code:-32603,message:'sample timed out'};
  let attempts=0;
  serverError=()=>++attempts===1?timeout:null;
  const [recovered,shared]=await Promise.all([request(id,'slow'),request(id,'slow','catch_up')]);
  assert.equal(recovered.text,markedText);
  assert.equal(recovered,shared);
  assert.equal(attempts,2);
  assert.deepEqual(calls.at(-1),calls.at(-2));
  assert.deepEqual(log.filter(e=>e.sourceTurnId==='slow'&&e.kind==='requested').map(e=>e.retry),[false,true]);
  serverError=()=>timeout;
  const limit=calls.length;
  assert.equal(await request(id,'exhausted','catch_up'),null);
  assert.equal(await request(id,'exhausted','catch_up'),null);
  assert.equal(calls.length,limit+2);
  assert.equal(log.at(-1).sampleTimeout,true);
  serverError=()=>({...timeout,message:'other error'});
  assert.equal(await request(id,'unrelated'),null);
  assert.equal(calls.length,limit+3);
  serverError=()=>{turnStarted(other,'newer');return timeout};
  assert.equal(await request(other,'stale'),null);
  assert.equal(calls.length,limit+4);
  serverError=null;
  const beforeSwitch=calls.length;
  const busy=new Promise(resolve=>{entered=resolve});
  hold=()=>new Promise(resolve=>{release=resolve;entered()});
  const away=request(id,'away','catch_up');
  await busy;
  const view=new AbortController();
  const waiting=Promise.race([away,new Promise(resolve=>view.signal.addEventListener('abort',()=>resolve('left')))]);
  view.abort();
  assert.equal(await waiting,'left');
  hold=null;
  turnStarted(other,'busy-0');
  await request(other,'busy-0');
  release();
  const saved=await away;
  assert.equal(saved.text,markedText);
  for(let i=1;i<=40;i++){
    const turn='busy-'+i;
    turnStarted(other,turn);
    assert.equal((await request(other,turn)).sourceTurnId,turn);
  }
  assert.equal(await request(id,'away','catch_up'),saved);
  assert.equal(calls.length,beforeSwitch+42);
  const returns=log.filter(e=>e.kind==='return_result'&&e.sourceTurnId==='away');
  assert.deepEqual(returns.map(e=>e.cache),['miss','reuse']);
  assert.ok(returns.every(e=>e.waitMs>=0&&e.responseId===saved.responseId&&!('text' in e)));
  // Repeated notifications must not discard the latest entry.
  turnStarted(other,'busy-40');
  await request(other,'busy-40','catch_up');
  assert.equal(calls.length,beforeSwitch+42);
  assert.equal(await request(other,'busy-0','catch_up'),null);
  // Still bounded when genuinely distinct chats fill the cache.
  for(let i=0;i<32;i++)await request('distinct-'+i,'t');
  assert.notEqual(await request(id,'away','catch_up'),saved);
  assert.equal(calls.length,beforeSwitch+75);
  await apply(change(trial,'disable'));
});

test('version-only updates require live validated or cached capture before switching',()=>{
  const info={state:'recording',at:new Date().toISOString(),appVersion:'26.1210.1.0',
    targets:[{connected:true,capture:{state:'compatible'}}]};
  assert.equal(ready(info),false);
  assert.ok(ready({...info,profileMode:'validated'}));
  assert.ok(ready({...info,profileMode:'cached'}));
  assert.equal(ready({...info,profileMode:'cached',targets:[]}),false);
  assert.equal(ready({...info,profileMode:'validated',at:'invalid'}),false);
});

test('return receipt and display stay separate and match the exact prediction and response',()=>{
  const row={id:'a',raw_json:JSON.stringify({responseId:'r'})};
  const shown={kind:'interaction',action:'shown',at:'later',prediction_id:'a',responseId:'r'};
  const receipt={kind:'receipt',site:'catch_up',at:'first',prediction_id:'a',responseId:'r'};
  assert.deepEqual(returnEvidence(row,[{...shown,responseId:'other'},{...shown,prediction_id:'b'},receipt]),
    {lastCatchUpAt:'first',lastShownAt:null});
  assert.deepEqual(returnEvidence(row,[shown,receipt]),{lastCatchUpAt:'first',lastShownAt:'later'});
});
