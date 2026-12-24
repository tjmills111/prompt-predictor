// Serialized into the reviewed desktop renderer. No new process or network listener.
export async function install(profile, choose, policyDecision) {
  const slot='__personalDraftSampler';
  const old=globalThis[slot];
  function publish(state){
    console.info('__PERSONAL_DRAFT',JSON.stringify({at:new Date().toISOString(),kind:'selection',
      state:state.state,revision:state.revision,loader:state.loader}));
    return state;
  }
  if (!profile.enabled) { old?.dispose(); return publish({state:'native'}); }
  // Follow a changed content suffix only on an already loaded application script.
  const loaders=[...document.scripts].map(s=>s.src).filter(src=>/^app:\/\/-\/assets\/348410\.[a-f0-9]+\.js$/.test(src));
  if(loaders.length!==1)return {state:loaders.length?'ambiguous_loader':'missing_loader'};
  const loader=loaders[0];
  const w=(await import(loader)).__webpack_require__;
  const hash=async text=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),b=>b.toString(16).padStart(2,'0')).join('');
  for (const [key,expected] of Object.entries(profile.bindings))
    if (typeof w?.m?.[key]!=='function'||await hash(String(w.m[key]))!==expected)
      return {state:'changed_binding',binding:key};
  const services=w('J3me').appServices, bridge=w('iQ1J').O, consume=w('nQsk').P;
  const Callback=w('ZG9f').A, send=w('YT6X').Y;
  if (!services.cumberbatch || !services.appServer || !services.statsigEvaluations) return {state:'unavailable'};
  if(!services.settings || !services.httpFetch || typeof send!=='function' ||
     typeof consume!=='function'||typeof Callback!=='function'||typeof bridge?.subscribe!=='function')
    return {state:'missing_service'};
  if(profile.engine && old?.engine===profile.engine && old.status().state!=='detached'){
      const updated=old.select(profile.trialThread,profile.revision);
      return updated.state==='active'?publish(updated):updated;
    }
  old?.dispose();
  const original=services.cumberbatch, pending=new Map(), recent=new Map(), metadata=new Map(), clean=[];
  let stopped=false, enabled=false, identity, accountId, policy, last=null, epoch=0, config;
  const seen=new Map();
  const key=t=>t.threadId+'/'+t.latestTurnId;
  function reset(){ epoch++; recent.clear(); metadata.clear(); seen.clear(); config=null; }
  function event(kind,t,extra={}) {
    last={at:new Date().toISOString(),kind,threadId:t.threadId,sourceTurnId:t.latestTurnId,...extra};
    console.info('__PERSONAL_DRAFT',JSON.stringify(last));
  }
  function rpc(method,params) {
    const id='personal-draft:'+crypto.randomUUID(), timeoutMs=method==='thread/sample'?90000:6000;
    return new Promise((resolve,reject)=>{
      const finish=(error,result)=>{
        pending.delete(id);clearTimeout(timer);
        if(!error)return resolve(result);
        const failure=Error(method+' failed');
        failure.sampleTimeout=method==='thread/sample'&&error.code===-32603&&error.message==='sample timed out';
        reject(failure);
      };
      const timer=setTimeout(()=>finish(true),timeoutMs+1000);
      pending.set(id,finish);
      send(services.appServer,{hostId:'local',request:{id,method,params},priority:'background',timeoutMs}).catch(()=>finish(true));
    });
  }
  clean.push(bridge.subscribe('mcp-response',e=>{
    const m=e.message;pending.get(m?.id)?.(m.error,m.result);
  }));
  function notify({data:d}){
    if(d?.type!=='mcp-notification'||d.hostId!=='local')return;
    const p=d.params;
    if(d.method==='account/updated'||d.method==='account/login/completed'){reset();return;}
    if(d.method==='turn/started'&&p?.threadId){
      seen.set(p.threadId,p.turn?.id);
      // Superseded turns already fail the latest-turn check. Don't let them
      // evict another chat's still-current result from the 32-entry cache.
      if(p.turn?.id){
        const prefix=p.threadId+'/';
        for(const k of recent.keys())if(k.startsWith(prefix)&&k!==prefix+p.turn.id)recent.delete(k);
      }
      if(seen.size>100)seen.delete(seen.keys().next().value);
    }
    if(d.method==='turn/moderationMetadata'&&p?.threadId&&p.turnId){
      const k=p.threadId+'/'+p.turnId;
      metadata.set(k,[...metadata.get(k)??[],p.metadata]);
      if(metadata.size>64)metadata.delete(metadata.keys().next().value);
    }
  }
  window.addEventListener('message',notify);
  clean.push(()=>window.removeEventListener('message',notify));
  function dispose(){
    if(stopped)return;
    stopped=true;reset();
    if(services.cumberbatch===wrapper)services.cumberbatch=original;
    for(const finish of [...pending.values()])finish(true);
    for(const cancel of clean.reverse())try{cancel()}catch{}
    if(globalThis[slot]?.dispose===dispose)delete globalThis[slot];
  }
  async function getConfig(){
    if(config?.until>Date.now())return config.value;
    const v=epoch;
    const call=services.httpFetch.fetch(crypto.randomUUID(),{url:'/wham/predictions/config',method:'GET',headers:{}});
    try{
      const {response}=await call;
      if(!response.ok)throw Error('Configuration unavailable');
      const value=await response.json();
      if(v===epoch)config={value,until:Date.now()+300000};
      return value;
    }finally{call[Symbol.dispose]?.()}
  }
  async function generate(t,callback,entry){
    const mode=choose(profile,t.threadId), v=epoch,k=key(t),start=performance.now(),requestedAt=new Date().toISOString();
    const current=()=>mode===choose(profile,t.threadId) && !stopped && enabled && policy && epoch===v && (!seen.has(t.threadId)||seen.get(t.threadId)===t.latestTurnId);
    if(!current())return null;
    if(!accountId || await hash(accountId)!==profile.account){
      event('native_fallback',t);
      return consume(original.requestUserMessagePrediction(t,callback));
    }
    if(!current()||!await consume(original.isEnabledByRemoteConfig()))return null;
    const cfg=await getConfig().catch(()=>{throw Error('Configuration unavailable')});
    const p=profile.prompts[mode];
    if(!current()||cfg.is_enabled!==true)return null;
    // Personal live and catch-up requests use 100% sampling after the enablement checks.
    const {thread:source}=await rpc('thread/read',{threadId:t.threadId,includeTurns:false});
    // Do not resume, reconfigure, or write to an unloaded conversation.
    if(source.status?.type==='notLoaded' && current()){
      event('native_unloaded',t);
      return consume(original.requestUserMessagePrediction(t,callback));
    }
    if(!current()||source.id!==t.threadId||source.ephemeral||source.modelProvider!=='openai'||
       source.collaborationMode?.mode==='plan'||cfg.unsupported_models?.some(x=>x===p.model||x===source.model))return null;
    const params={threadId:t.threadId,expectedTurnId:t.latestTurnId,prompt:p.prompt,model:p.model,effort:p.effort,
      threadSource:'composer_predictions',turnTrigger:'composer_predictions',disableMcp:true,
      responsesapiClientMetadata:{prediction_source_thread_id:t.threadId,prediction_source_turn_id:t.latestTurnId,prediction_trigger:t.generationTrigger}};
    const formattedHash=await hash(params.prompt);
    if(!current())return null;
    if(entry.retry&&(recent.get(k)!==entry||policyDecision(metadata.get(k),policy)))return null;
    if(formattedHash!==p.formattedHash){event('prompt_hash_mismatch',t);return null;}
    const proof={mode,promptVersion:p.promptVersion,originalHash:p.originalHash,formattedHash,bytes:p.bytes,
      model:params.model,requestedEffort:params.effort,sourceEffort:source.reasoningEffort,sourceModel:source.model,
      trigger:t.generationTrigger,retry:entry.retry};
    event('requested',t,proof);
    let answer;
    try{answer=await rpc('thread/sample',params);}
    catch(e){
      // Spend the same single retry as catch-up. Never fan out concurrent samples.
      if(!e.sampleTimeout||entry.retry)throw e;
      if(!current()||recent.get(k)!==entry||policyDecision(metadata.get(k),policy))return null;
      entry.retry=true;
      event('timeout_retry',t,proof);
      return generate(t,callback,entry);
    }
    if(!answer?.responseId||answer.sourceTurnId!==t.latestTurnId){
      event('incompatible_response',t);return null;
    }
    if(!current()||policyDecision(metadata.get(k),policy))return null;
    const parsed=JSON.parse(answer.text);
    if(!Object.hasOwn(parsed,'suggestion')||!(parsed.suggestion===null||typeof parsed.suggestion==='string'))throw Error('Invalid draft');
    // The recorder excludes this exact message from suggestion comparisons.
    const emptyMessage='No useful next message suggested.';
    let text=parsed.suggestion?.trim()||emptyMessage;
    let formatting;
    if(mode==='04'){
      const [marker]=p.markers;
      let body=text;
      for(;;){
        const previous=body;
        for(const {open,close} of p.markers){
          if(body.slice(0,open.length).toLowerCase()===open.toLowerCase())body=body.slice(open.length).trimStart();
          if(body.slice(-close.length).toLowerCase()===close.toLowerCase())body=body.slice(0,-close.length).trimEnd();
        }
        if(body===previous)break;
      }
      if(!body||body===emptyMessage)text=emptyMessage;
      else text='\n'+marker.open+' '+body+'\n\n'+marker.close+'\n\n';
      // Keep the actual model field on the receipt, never on diagnostic events.
      formatting={...marker,generated:parsed.suggestion,body:text===emptyMessage?null:body};
    }
    const verified=answer.effectiveReasoningEffort??null;
    if((answer.model && answer.model!==p.model)||(verified && verified!==p.effort)){
      event('mismatch',t,{...proof,reportedModel:answer.model,reportedEffort:verified});
      return null;
    }
    const response={requestedAt,hostKind:'local',text,responseId:answer.responseId,generationTrigger:t.generationTrigger,
      generationSource:'personal_thread_sample',sourceTurnId:t.latestTurnId,model:params.model,reasoningEffort:verified,
      configuredReasoningEffort:params.effort,parentModel:source.model,parentReasoningEffort:source.reasoningEffort,
      promptVersion:p.promptVersion,predictionProfileHash:formattedHash,personalDraft:proof,...(formatting?{formatting}:{}),
      totalDurationMs:Math.round(performance.now()-start),inputTokens:answer.inputTokens,cachedInputTokens:answer.cachedInputTokens};
    event('completed',t,{...proof,responseId:answer.responseId,reportedEffort:verified,reportedModel:answer.model??null,
      durationMs:response.totalDurationMs,hasSuggestion:text!==emptyMessage});
    return response;
  }
  const wrapper={
    isEnabledByRemoteConfig:(...args)=>original.isEnabledByRemoteConfig(...args),
    requestUserMessagePrediction(t,callback){
      if(stopped && services.cumberbatch!==wrapper)
        return services.cumberbatch.requestUserMessagePrediction(t,callback);
      if(t.hostId!=='local'||!t.threadId||!t.latestTurnId||!['live','catch_up'].includes(t.generationTrigger))
        return original.requestUserMessagePrediction(t,callback);
      if(!enabled||!policy){
        event('native_fallback',t);
        return original.requestUserMessagePrediction(t,callback);
      }
      if(seen.has(t.threadId)&&seen.get(t.threadId)!==t.latestTurnId)return Promise.resolve(null);
      const k=key(t), returning=t.generationTrigger==='catch_up';
      let entry=recent.get(k);
      const lookup=returning?{started:performance.now(),cache:!entry?'miss':entry.recoverable?'retry':'reuse'}:null;
      // Other transport errors wait for a new return request.
      if(!entry||(returning&&entry.recoverable)){
        if(!entry&&recent.size>=32)recent.delete(recent.keys().next().value);
        entry={recoverable:false,retry:!!entry};
        recent.set(k,entry);
        entry.job=generate(t,callback,entry).catch(e=>{
          const stage=/^thread\/(read|sample) failed$/.test(e?.message)?e.message:
            e?.message==='Configuration unavailable'?'config':'draft';
          if(recent.get(k)!==entry)return null;
          entry.recoverable=!entry.retry&&stage!=='draft';
          event('error',t,{stage,trigger:t.generationTrigger,retry:entry.retry,sampleTimeout:!!e.sampleTimeout});
          return null;
        });
      }
      if(!returning)return entry.job;
      // The app treats a fulfilled null as fresh indefinitely. Keep the
      // initial failure in its error state until a subsequent mount.
      return entry.job.then(value=>{
        if(entry.recoverable&&recent.get(k)===entry)throw Error('Prediction temporarily unavailable');
        // The view may have stopped waiting. Only the app hook establishes receipt.
        if(value?.personalDraft&&!stopped)event('return_result',t,{cache:lookup.cache,
          waitMs:Math.round(performance.now()-lookup.started),responseId:value.responseId});
        return value;
      });
    }
  };
  function status(){return {loader,state:stopped?'native':!enabled?'preference_off':!policy?'native_policy_unavailable':
    services.cumberbatch===wrapper?'active':'detached',revision:profile.revision,defaultMode:choose(profile),trialThread:profile.trialThread,last};}
  try{
    const subscribe=async(fn,handler)=>{
      const cb=new Callback(handler);clean.push(()=>cb[Symbol.dispose]?.());
      const call=fn(cb);clean.push(()=>call[Symbol.dispose]?.());
      const sub=await call;clean.push(()=>sub?.[Symbol.dispose]?.());
    };
    await subscribe(cb=>services.settings.subscribe('composer-predictions-enabled',cb),x=>{
      if(enabled!==(x.effective===true))reset();
      enabled=x.effective===true;
    });
    await subscribe(cb=>services.statsigEvaluations.subscribe(cb),x=>{
      const id=JSON.stringify([x?.accountId,x?.userId]);
      const client=globalThis.__STATSIG__?.instances?.[x?.sdkKey], user=client?.getContext()?.user;
      let next;
      if(x?.hasEvaluations&&x.accountId&&x.userId&&client?.loadingStatus==='Ready'&&user?.userID===x.userId&&user.customIDs?.account_id===x.accountId){
        const item=client.getDynamicConfig('codex-app-cumberbatch-mod-policy',{disableExposureLog:true});
        if(item.details?.reason?.endsWith(':Recognized')&&item.value&&typeof item.value==='object')next=item.value;
      }
      if(id!==identity||JSON.stringify(next)!==JSON.stringify(policy))reset();
      identity=id;accountId=x?.accountId;policy=next;
    });
    if(profile.bindOnly){
      const id=accountId;
      dispose();
      return enabled && policy && id ? {state:'bound',account:await hash(id)} :
        {state:enabled?'native_policy_unavailable':'preference_off'};
    }
    services.cumberbatch=wrapper;
    function select(thread,revision){
      if(thread!==profile.trialThread){
        // Keep unrelated requests and their callbacks alive across a trial switch.
        const changed=new Set([thread,profile.trialThread]);
        for(const key of recent.keys())if(changed.has(key.split('/')[0]))recent.delete(key);
        profile.trialThread=thread;
        profile.revision=revision;
      }
      return status();
    }
    globalThis[slot]={status,dispose,select,engine:profile.engine};
    const result=status();
    return result.state==='active'?publish(result):result;
  }catch(e){dispose();throw e;}
}
