// No timer or polling. Called on attach, draft events and recorder receipts only.
export class DeliveryHealth {
  constructor(warn, now=Date.now) {
    this.warn=warn;
    this.now=now;
    this.since=now();
    this.fallbacks=new Set();
    this.state='starting';
    this.failures=0;
    this.problem=null;
  }
  snapshot(){
    return {state:this.state,revision:this.revision,loader:this.loader,problem:this.problem,
      failures:this.failures,lastReceipt:this.lastReceipt,lastError:this.lastError};
  }
  issue(reason){
    const changed=this.problem!==reason;
    this.problem=reason;
    this.lastError={reason,at:new Date(this.now()).toISOString()};
    if(changed)this.warn(reason);
  }
  attached({state,revision,loader,binding}){
    if(revision!==this.revision)this.lastReceipt=undefined;
    if(state==='active'&&this.state==='active'&&revision===this.revision)return;
    this.state=state;
    this.revision=revision;
    this.loader=loader;
    if(!['native','active','preference_off'].includes(state))this.issue(binding?state+'_'+binding:state);
    else {this.problem=null;this.failures=0;}
  }
  onEvent(e) {
    if(Date.parse(e.at)<this.since)return;
    if(e.kind==='selection'){
      if(e.revision!==this.revision)this.since=Date.parse(e.at);
      return this.attached(e);
    }
    if(['native','preference_off'].includes(this.state))return;
    if(e.kind==='native_unloaded'||e.kind==='native_fallback'){
      // Match the sampler's bounded cache. Duplicate callbacks can reuse a result.
      this.fallbacks.add(e.threadId+'/'+e.sourceTurnId);
      if(this.fallbacks.size>32)this.fallbacks.delete(this.fallbacks.values().next().value);
    }
    if(['mismatch','incompatible_response','prompt_hash_mismatch'].includes(e.kind))this.issue(e.kind);
    if(e.kind==='error'){
      this.lastError={reason:e.stage,at:e.at};
      if(++this.failures>=2)this.issue('repeated_request_failure');
    }
    if(e.kind==='completed')this.failures=0;
  }
  receipt(target,p){
    if(!target||target.hostId!=='local'||p?.hostKind==='cloud'||['native','starting'].includes(this.state))return;
    // Cached or in-flight results from before a selection change cannot prove the new choice.
    if(!p||!(Date.parse(p.requestedAt)>=this.since))return;
    if(p.generationSource==='personal_thread_sample'){
      let mode;
      try{mode=this.selected(target.threadId);}catch{return this.issue('unreadable_selection');}
      const expected=this.profiles[mode], proof=p.personalDraft;
      if(!expected||!p.responseId||p.sourceTurnId!==target.latestTurnId||proof?.mode!==mode||
         proof.originalHash!==expected.originalHash||proof.formattedHash!==expected.formattedHash||
         p.predictionProfileHash!==expected.formattedHash||proof.promptVersion!==expected.promptVersion||
         p.promptVersion!==expected.promptVersion||p.model!==expected.model||proof.model!==expected.model||
         p.configuredReasoningEffort!==expected.effort||proof.requestedEffort!==expected.effort||
         (p.reasoningEffort!=null&&p.reasoningEffort!==expected.effort))return this.issue('invalid_receipt');
      if(Date.parse(p.requestedAt)<Date.parse(this.lastError?.at))return;
      this.state='active';this.failures=0;this.problem=null;
      this.lastReceipt={at:new Date(this.now()).toISOString(),version:p.promptVersion};
    }else if(p.responseId && ['live','catch_up'].includes(target.generationTrigger) && this.state==='active' &&
             !this.fallbacks.has(target.threadId+'/'+target.latestTurnId)){
      this.issue('unexpected_native_draft');
    }
  }
}
