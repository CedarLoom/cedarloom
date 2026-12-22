// The minimum Claude Code version is `claudeCode` in the plugin's core/release.json: the CI pin and every version of its major
// in the README equal it, so CI and the release's install check never run an older or a newer one.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isMain } from './main.mjs';

export function problems(root) {
  const read = (path) => readFileSync(join(root, path), 'utf8');
  const minimum = JSON.parse(read('plugins/cedarloom/core/release.json')).claudeCode.replace(/^>=/, '');
  const pin = JSON.parse(read('.github/claude-code/package.json')).dependencies['@anthropic-ai/claude-code'];
  const major = minimum.split('.')[0];
  const readme = read('README.md').match(new RegExp('(?<![\\d.])' + major + '\\.\\d+\\.\\d+', 'g')) ?? [];
  return [
    ...(pin === minimum ? [] : [`.github/claude-code/package.json pins ${pin}, the minimum in release.json is ${minimum}`]),
    ...(readme.length ? [] : [`README.md does not name the minimum ${minimum}`]),
    ...readme.filter((v) => v !== minimum).map((v) => `README.md names ${v}, the minimum in release.json is ${minimum}`),
  ];
}

if (isMain(import.meta.url)) {
  const found = problems(resolve(import.meta.dirname, '../..'));
  for (const line of found) console.error(line);
  process.exitCode = found.length ? 1 : 0;
}
