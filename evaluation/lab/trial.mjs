// Pure selection for a single prediction. No app connection, hooks or startup tasks.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const expected = {
  baseline: 'a7adeecf98d1a984c91bd1b20883c10906c121471579436ef53c73931da38871',
  '04': '8a5abe2ae8567869076ee978a907d302fd44e3bcb64aa5708cac5749a5451e0a',
};
const read = name => readFileSync(new URL(name, import.meta.url), 'utf8').replace(/\r\n?/g, '\n').trim();
const digest = text => createHash('sha256').update(text).digest('hex');

export function buildTrial() {
  const baseline = read('../../prompt.txt');
  const prompts = {baseline, '04': read('../../delivery/04.txt')};
  for (const [key, text] of Object.entries(prompts)) {
    if (digest(text) !== expected[key]) throw Error('Review changed prompt before trial: ' + key);
  }
  // Resolve after the shared config cache, before native schema formatting.
  return function select(config, threadId, trial) {
    if (!trial || !threadId || threadId !== trial.threadId || trial.version === 'off') return config;
    if (!Object.hasOwn(prompts, trial.version)) throw Error('Unknown trial version');
    const {prompt_with_schema, ...rest} = config;
    return {...rest, prompt: prompts[trial.version],
      prompt_version: 'pp-' + trial.version + '-' + expected[trial.version].slice(0, 12)};
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const select = buildTrial();
  const result = {};
  for (const version of ['baseline', '04']) {
    const config = select({}, 'fixture', {threadId:'fixture', version});
    result[version] = { ...config, bytes:Buffer.byteLength(config.prompt), sha256:digest(config.prompt) };
  }
  console.log(JSON.stringify(result));
}
