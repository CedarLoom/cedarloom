import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { type Project, withGitlab } from './fake-gitlab.mts';
import { configWith, drop, end, gh, root, skillStep, start, startFlowRun, stateOf, template } from './flow-runner-env.mts';
const { DIR, remember } = await import('../src/common.mts');
const { RUN_DRAFT } = await import('../src/runs/draft.mts');
const { recordJson } = await import('../src/runs/facts.mts');
const { writeTicket } = await import('../src/runs/ticket.mts');

const user = join(root, 'config', 'cedarloom', 'cedarloom.json'), own = JSON.parse(readFileSync(user, 'utf8'));
writeFileSync(user, JSON.stringify({ ...own, repos: { ...own.repos, 'o/web': { workMode: 'maintain' }, 'o/hub': { workMode: 'maintain' }, 'o/alone': { path: '/srv/alone', watched: false } } }));
// o/hub stays on GitHub.
const config = configWith();
for (const repo of ['o/r', 'o/web']) remember(repo, { ...config, providers: { ...config.providers, repository: 'gitlab', issues: 'gitlab' } });
template('look', 'look', [skillStep('look', 'read-only', 'done'), end('done', 'done'), end('failed', 'failed')]);

// What the write step of a run makes of an idea with line, whose draft has a part for o/web, and how many writes it sent.
async function written(line: string, web: Project = {}, visibility = 'private') {
  gh({});
  const runId = startFlowRun(start('look', { branch: 'refine/1' })), read = { title: 'Add dates', body: `Dates.\n\n${line}` };
  recordJson(runId, 'ticket-read-look.json', 'ticket-read', 'look', read);
  recordJson(runId, 'draft.json', RUN_DRAFT, 'look', { ticket: { body: 'The API.', risk: 'low' }, parts: [{ id: 'web', title: 'Show dates', body: 'The web.', repository: 'o/web' }] });
  let out: unknown, sent = -1;
  try {
    await withGitlab({ issues: { 1: { title: read.title, description: read.body, labels: ['cl:refine'] } }, projects: { 'o/r': { visibility }, 'o/web': web } }, async (writes) => {
      out = writeTicket(stateOf(runId), 'write');
      sent = (await writes()).length;
    });
  } finally { drop(runId); }
  return { out, sent };
}
const refused = (output: string) => ({ out: { outcome: 'rejected', output }, sent: 0 });

test('parts in other repositories: each failed check writes nothing and gives its reason', async () => {
  assert.deepEqual(await written('**Repositories:** o/web, web'), refused('the line Repositories holds web: write each repository as owner/repo, separated by commas'));
  assert.deepEqual(await written('**Repositories:** o/web, o/new, o/alone'), refused('not watched by CedarLoom: o/new, o/alone'));
  assert.deepEqual(await written('**Repositories:** o/web, o/hub'), refused('the code and the tickets of o/r, o/web, o/hub are not all on one host'));
  assert.deepEqual(await written('**Repositories:** o/web', { access: 20 }), refused('me added the label cl:refine and has no write access to o/web'));
  assert.deepEqual(await written('**Repositories:** o/web', { visibility: 'public' }), refused('the repositories are not all public or all private: o/r is private, o/web is public'));
  // Every account of the host reads an internal project, and nobody else.
  assert.deepEqual(await written('**Repositories:** o/web', { visibility: 'public' }, 'internal'), refused('the repositories are not all public or all private: o/r is internal, o/web is public'));
  // The watcher added the label itself, so its account's access does not stand in for that of the line's author.
  const asks = join(DIR, 'plan-asks.json');
  writeFileSync(asks, JSON.stringify({ 'o/r#1': { at: new Date().toISOString(), refined: 1 } }));
  assert.deepEqual(await written('**Repositories:** o/web'), refused('CedarLoom added the label cl:refine itself, which files no part in another repository: someone with write access to o/r, o/web has to add it'));
  rmSync(asks);
  assert.deepEqual(await written('No line.'), refused('the draft has a part for o/web, which no line Repositories of the ticket names'));
});
