// Read only the two reviewed chunks in the installed Windows package. Never
// execute bundle text or obtain debugger expressions from it or from the cache.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { captureLocations, requiredHooks } from './compatibility.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const anchors = {
  live: ['requestUserMessagePrediction(c,p)', 'f.sourceTurnId===n.turnId', 'Cumberbatch background prediction did not finish'],
  interaction: ['if("shown"===n)', 'if("accepted"===n)'],
  catch_up: ['requestUserMessagePrediction(r,o)', 'staleTime:1/0'],
  submission: ['"cloud"===t.hostKind?t.sourceThreadId:n', 't.predictionThreadId', 't.predictionTurnId'],
};

function read(fd, offset, size, max) {
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(size) || size < 1 || size > max)
    throw Error('Invalid or oversized package entry');
  const buffer = Buffer.alloc(size);
  if (fs.readSync(fd, buffer, 0, size, offset) !== size) throw Error('Truncated package entry');
  return buffer;
}

export function inspectPackage(archive, baseline) {
  const fd = fs.openSync(archive, 'r');
  try {
    const prefix = read(fd, 0, 16, 16);
    const start = 8 + prefix.readUInt32LE(4), length = prefix.readUInt32LE(12);
    if (prefix.readUInt32LE(0) !== 4 || start < length + 16 || start > length + 20)
      throw Error('Unexpected archive header');
    const header = JSON.parse(read(fd, 16, length, 16 * 1024 * 1024));
    const chunks = header.files.webview.files.assets.files.async.files;
    const mapping = {};
    for (const [old, spec] of Object.entries(baseline.scripts)) {
      const id = old.split('.')[0];
      const candidates = Object.keys(chunks).filter(n => n.startsWith(id + '.') && /^\d+\.[a-f0-9]+\.js$/.test(n));
      if (candidates.length !== 1) throw Error('Missing or ambiguous chunk ' + id);
      const [name] = candidates, entry = chunks[name];
      if (entry.integrity?.algorithm !== 'SHA256' || !/^\d+$/.test(entry.offset)) throw Error('Unknown integrity format');
      const bytes = read(fd, start + Number(entry.offset), entry.size, 24 * 1024 * 1024);
      const sha256 = hash(bytes);
      if (sha256 !== entry.integrity.hash) throw Error('Package integrity mismatch: ' + name);
      const source = bytes.toString('utf8');
      captureLocations(source, { ...spec, sha256 });
      for (const hook of spec.hooks) {
        const pos = source.indexOf(hook.needle);
        const nearby = source.slice(Math.max(0, pos - 400), pos + hook.needle.length + 350);
        if (!anchors[hook.name]?.every(text => nearby.includes(text)))
          throw Error('Changed prediction context: ' + hook.name);
      }
      mapping[old] = { name, sha256 };
    }
    return mapping;
  } finally { fs.closeSync(fd); }
}

function assemble(baseline, version, mapping) {
  const scripts = {};
  for (const [old, spec] of Object.entries(baseline.scripts)) {
    const { name, sha256 } = mapping[old];
    if (!/^\d+\.[a-f0-9]+\.js$/.test(name) || name.split('.')[0] !== old.split('.')[0] ||
        !/^[a-f0-9]{64}$/.test(sha256) || scripts[name]) throw Error('Invalid capture mapping');
    scripts[name] = { sha256, hooks: spec.hooks };
  }
  const hooks = Object.values(scripts).flatMap(s => s.hooks.map(h => h.name));
  if (hooks.length !== requiredHooks.length || !requiredHooks.every(h => hooks.includes(h)))
    throw Error('Incomplete hook set');
  return { appVersion:version, scripts };
}

export function resolveProfile(baseline, version, archive, cache) {
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(version)) throw Error('Unknown installed version');
  if (version === baseline.appVersion) return { profile:baseline, mode:'reviewed' };
  // The cache is only a mapping. Runtime script hashes and hook sites are
  // independently checked on every attachment, including a cached launch.
  const key = hash(JSON.stringify([baseline, anchors, version]));
  try {
    const saved = JSON.parse(fs.readFileSync(cache, 'utf8'));
    if (saved.key === key) return { profile:assemble(baseline, version, saved.mapping), mode:'cached' };
  } catch (error) { if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error; }
  const mapping = inspectPackage(archive, baseline);
  const profile = assemble(baseline, version, mapping);
  const temp = cache + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temp, JSON.stringify({ key, version, mapping }, null, 2), {flag:'wx'});
    fs.renameSync(temp, cache);
  } finally { fs.rmSync(temp, {force:true}); }
  return { profile, mode:'validated' };
}
