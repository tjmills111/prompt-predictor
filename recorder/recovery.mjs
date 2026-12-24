// Capture incompatibility requires review; transport failures earn bounded retries.
export class IncompatibleCapture extends Error {}
export function isTemporary(error) {
  return /Debugger (?:timeout|disconnected|not connected|connect timeout|connect failed|socket error)|Cannot find context|Execution context was destroyed|No script with given id/i.test(String(error?.message ?? error));
}
export class RecoveryGate {
  constructor(now = Date.now) {
    this.now = now; this.entries = new Map();
    this.lastPoll = now(); this.wakeUntil = 0;
    this.offlineSince = this.incompleteSince = null;
  }
  // A long pause in the two-second loop is a wake signal, not proof of sleep.
  poll() {
    const now=this.now(), gap=now-this.lastPoll;
    this.lastPoll=now;
    if(gap<30000)return false;
    this.offlineSince=this.incompleteSince=null;
    this.wakeUntil=now+180000;
    for(const [key,s] of this.entries)if(s.kind==='temporary')this.reset(key);
    return true;
  }
  offline(available,connected) {
    const now=this.now();
    this.offlineSince=available||connected ? null : (this.offlineSince??now);
    return this.offlineSince!==null && now-this.offlineSince>=45000 && now>=this.wakeUntil;
  }
  incomplete(available,complete,hardFailure) {
    const now=this.now();
    this.incompleteSince=available&&!complete ? (this.incompleteSince??now) : null;
    return this.incompleteSince!==null && now-this.incompleteSince>=90000 &&
      (hardFailure || now>=this.wakeUntil);
  }
  // Retry setup only. Never sample a turn or bypass a policy/compatibility check.
  async attachDelivery(attach,current,wait=ms=>new Promise(resolve=>setTimeout(resolve,ms).unref())) {
    let result;
    for(const delay of [0,2500,7500,15000,30000,30000,30000,30000,30000]){
      if(delay>7500 && (this.now()>=this.wakeUntil || result.state==='preference_off'))break;
      if(delay)await wait(delay);
      if(!current())return;
      try{result=await attach();}
      catch(error){
        if(!isTemporary(error)||this.now()>=this.wakeUntil)throw error;
        result={state:'unavailable'};
      }
      if(!['missing_loader','unavailable','native_policy_unavailable','preference_off'].includes(result.state))break;
    }
    return result;
  }
  state(key) { return this.entries.get(key) ?? { attempts: 0, nextAt: 0, blocked: false }; }
  ready(key) { const s = this.state(key); return !s.blocked && this.now() >= s.nextAt; }
  fail(key, error) {
    const prior = this.state(key), attempts = prior.attempts + 1;
    const kind = error instanceof IncompatibleCapture ? 'incompatible' : isTemporary(error) ? 'temporary' : 'needs_review';
    const now=this.now();
    const blocked = kind !== 'temporary' || (attempts > 3 && now>=this.wakeUntil);
    const delay=[2000,5000,15000][attempts - 1]??30000;
    const nextAt=attempts>3 ? Math.min(now+delay,this.wakeUntil) : now+delay;
    const value = { attempts, kind, blocked, reason: String(error.message ?? error), nextAt: blocked ? null : nextAt };
    this.entries.set(key, value); return value;
  }
  reset(key) { this.entries.delete(key); }
  healthy(key, since) { if (this.now() - since >= 30000) this.reset(key); }
}
