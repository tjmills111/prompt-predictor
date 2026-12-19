// Capture incompatibility requires review; transport failures earn bounded retries.
export class IncompatibleCapture extends Error {}
export function isTemporary(error) {
  return /Debugger (?:timeout|disconnected|not connected|connect timeout|connect failed|socket error)|Cannot find context|Execution context was destroyed|No script with given id/i.test(String(error?.message ?? error));
}
export class RecoveryGate {
  constructor(now = Date.now) { this.now = now; this.entries = new Map(); }
  state(key) { return this.entries.get(key) ?? { attempts: 0, nextAt: 0, blocked: false }; }
  ready(key) { const s = this.state(key); return !s.blocked && this.now() >= s.nextAt; }
  fail(key, error) {
    const prior = this.state(key), attempts = prior.attempts + 1;
    const kind = error instanceof IncompatibleCapture ? 'incompatible' : isTemporary(error) ? 'temporary' : 'needs_review';
    const blocked = kind !== 'temporary' || attempts > 3;
    const value = { attempts, kind, blocked, reason: String(error.message ?? error), nextAt: blocked ? null : this.now() + [2000, 5000, 15000][attempts - 1] };
    this.entries.set(key, value); return value;
  }
  reset(key) { this.entries.delete(key); }
  healthy(key, since) { if (this.now() - since >= 30000) this.reset(key); }
}
