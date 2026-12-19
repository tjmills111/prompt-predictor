import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { captureLocations, captureCompatibility } from './compatibility.mjs';

test('capture rejects changed source and ambiguous hooks before installing any', () => {
  const source = 'before();\nfunction capture(){return 1;}';
  const spec = { sha256: createHash('sha256').update(source).digest('hex'), hooks: [{ name: 'receipt', needle: 'function capture(){', after: true }] };
  assert.deepEqual(captureLocations(source, spec).map(({lineNumber,columnNumber}) => ({lineNumber,columnNumber})), [{lineNumber:1,columnNumber:19}]);
  assert.throws(() => captureLocations(source + 'changed', spec), /hash mismatch/);
  assert.throws(() => captureLocations(source, {...spec, hooks:[{name:'wrong',needle:'missing'}]}), /Changed\/ambiguous/);
  assert.throws(() => captureLocations(source, {...spec, hooks:[{name:'ambiguous',needle:'r'}]}), /Changed\/ambiguous/);
});

test('an updated app with renamed files reports all missing capture hooks explicitly', () => {
  const profile = {appVersion:'known',scripts:{'old.js':{}}};
  const result = captureCompatibility(new Set(), new Set(['new.js']), profile);
  assert.equal(result.state, 'unsupported_or_loading');
  assert.deepEqual(result.missingScripts, ['old.js']);
  assert.deepEqual(result.missingHooks, ['live','catch_up','submission','interaction']);
  assert.equal(captureCompatibility(new Set(result.missingHooks), new Set(['old.js']), profile).state, 'compatible');
  assert.equal(captureCompatibility(new Set(result.missingHooks), new Set(['old.js']), profile, 'hash mismatch').state, 'incompatible');
});
