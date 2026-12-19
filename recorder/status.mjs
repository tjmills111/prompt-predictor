import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

export function recorderProcessAlive(owner) {
  if (!Number.isInteger(owner?.pid) || owner.pid <= 0 || owner.state === 'stopped') return false;
  try {
    process.kill(owner.pid, 0);
  } catch (error) {
    if (error.code === 'ESRCH') return false;
    return true; // An inaccessible process may still own the lock.
  }
  const recordedAt = Date.parse(owner.startedAt ?? owner.at);
  if (process.platform !== 'win32' || !Number.isFinite(recordedAt)) return true;
  try {
    const started = execFileSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      `$p=Get-Process -Id ${owner.pid} -ErrorAction SilentlyContinue; if(!$p){'missing'}elseif($p.StartTime){$p.StartTime.ToUniversalTime().ToString('o')}`
    ], { encoding: 'utf8', windowsHide: true, timeout: 4000 }).trim();
    if (started === 'missing') return false;
    const startedAt = Date.parse(started);
    return !Number.isFinite(startedAt) || startedAt <= recordedAt;
  } catch {
    return true; // Take over only when the old owner's identity can be ruled out.
  }
}

// Windows readers can briefly deny replacement. Keep the previous complete
// snapshot and let the recorder's next normal heartbeat retry.
export function writeStatus(file, status) {
  const temporary = file + '.tmp';
  try {
    fs.writeFileSync(temporary, JSON.stringify(status, null, 2));
    fs.renameSync(temporary, file);
    return true;
  } catch (error) {
    if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error;
    return false;
  }
}
