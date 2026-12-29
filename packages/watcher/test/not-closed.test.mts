import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Worker } from 'node:worker_threads';

// The watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'not-closed-'));
process.env['XDG_STATE_HOME'] = root;
mkdirSync(join(root, 'cedarloom', 'watcher'), { recursive: true });
const config = join(process.env['XDG_CONFIG_HOME']!, 'cedarloom');
mkdirSync(config, { recursive: true });
writeFileSync(join(config, 'cedarloom.json'), JSON.stringify({ providers: { issueMap: { PROJ: { issues: 'jira', repo: 'o/w' } } }, watch: { repos: { 'o/w': { path: join(root, 'w') } } } }));

// A Jira whose one closing step rejects, on a thread of its own, as the provider blocks this one while it waits. It answers /writes with
// the writes it got.
const JIRA = `
const { parentPort } = require('node:worker_threads');
const comments = [], writes = [];
require('node:http').createServer(async (req, res) => {
  let text = '';
  for await (const chunk of req) text += chunk;
  const url = req.url.split('?')[0], body = text ? JSON.parse(text) : null;
  if (req.method !== 'GET') writes.push([req.method, url.split('/PROJ-1')[1], body]);
  if (req.method === 'POST' && url.endsWith('/comment')) comments.push({ id: '1', created: '2026-12-10T10:00:00.000+0000', body: body.body });
  const answer = url === '/writes' ? writes
    : url.endsWith('/transitions') ? { transitions: [{ id: '2', name: 'Reject', to: { name: 'Rejected', statusCategory: { key: 'done' } }, fields: {} }] }
    : url.endsWith('/comment') ? { startAt: 0, total: comments.length, comments, id: '1' }
    : { id: '1', key: 'PROJ-1', fields: { summary: 'T', status: { name: 'In Review', statusCategory: { key: 'indeterminate' } }, labels: ['cl:session'] } };
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(answer));
}).listen(0, '127.0.0.1', function () { parentPort.postMessage(this.address().port); });
`;

test('watcher close: a merged ticket no step of its tracker completes stays open and goes to the owner with the steps, told once', async (t) => {
  const jira = new Worker(JIRA, { eval: true, execArgv: [] });
  t.after(() => jira.terminate());
  const port = await new Promise<number>((done) => { jira.once('message', done); });
  process.env['JIRA_URL'] = `http://127.0.0.1:${port}`;
  const { closeOutside } = await import('../src/ends.mts');
  closeOutside('PROJ', 1, 'https://github.com/o/w/pull/7');
  closeOutside('PROJ', 1, 'https://github.com/o/w/pull/7');
  const writes = await (await fetch(`http://127.0.0.1:${port}/writes`)).json() as [string, string, { body?: string; update?: object }][];
  const said = writes.filter(([, path]) => path === '/comment').map(([, , body]) => body.body!);
  assert.equal(said.length, 1);
  assert.match(said[0]!, /"Reject" \(to "Rejected"\)[^]*https:\/\/github\.com\/o\/w\/pull\/7/);
  assert.deepEqual(writes.filter(([, path]) => path === '/transitions'), []);
  assert.deepEqual(writes.filter(([method]) => method === 'PUT').slice(0, 2).map(([, , body]) => body.update), [{ labels: [{ add: 'cl:needs-human' }] }, { labels: [{ remove: 'cl:session' }] }]);
});
