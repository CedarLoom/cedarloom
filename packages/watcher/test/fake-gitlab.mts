// A GitLab API of one project for the issue provider, in a process of its own, as the provider waits for each answer: it keeps the issues,
// their blockers and the notes it is sent as they are, and logs each write. It fails the writes of a path that holds refuse once, and ends with the test's
// process.
import { spawn } from 'node:child_process';
import { once } from 'node:events';

export type Write = { method: string; path: string; body: Record<string, string> };
type State = { issues: Record<number, { title: string; description: string; labels?: string[] }>; refuse?: string };

const SERVER = `const { createServer } = require('node:http');
const { issues, ...ctl } = JSON.parse(process.argv[1]), writes = [], notes = [], links = {}, at = '2026-12-01T00:00:00Z';
let refuse = ctl.refuse;
const shown = (n) => ({ iid: Number(n), state: 'opened', labels: [], author: { username: 'me' }, created_at: at, updated_at: at, web_url: 'http://' + server.address().address + ':' + server.address().port + '/o/r/-/issues/' + n, ...issues[n] });
const server = createServer(async (req, res) => {
  let text = '';
  for await (const chunk of req) text += chunk;
  const send = (value, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
  if (req.url === '/writes') return send(writes);
  const path = req.url.split('?')[0].replace('/api/v4/projects/o%2Fr', ''), body = text ? JSON.parse(text) : {}, n = /^\\/issues\\/(\\d+)/.exec(path)?.[1];
  if (path.endsWith('/graphql')) return send({ data: { project: { issue: { notes: { pageInfo: { hasNextPage: false }, nodes: [] } } } } });
  if (req.method === 'GET') return send(path === '/api/v4/user' ? { username: 'me' } : path.endsWith('/notes') ? notes : path.endsWith('/links') ? (links[n] ?? []).map((iid) => ({ ...shown(iid), link_type: 'is_blocked_by' })) : n ? shown(n) : path === '/issues' ? Object.keys(issues).map(shown) : []);
  if (refuse && path.includes(refuse)) { refuse = undefined; return send({ message: 'down' }, 502); }
  writes.push({ method: req.method, path, body });
  if (path.endsWith('/notes')) { notes.push({ id: notes.length + 1, system: false, author: { username: 'me' }, created_at: at, body: body.body }); return send(notes.at(-1), 201); }
  if (path.endsWith('/links')) { (links[n] ??= []).push(Number(body.target_issue_iid)); return send({}, 201); }
  const id = n ?? Object.keys(issues).length + 1;
  const { labels, add_labels: add, remove_labels: gone, ...change } = body, names = (list) => (list ? list.split(',') : []);
  issues[id] = { ...issues[id], ...change, labels: [...(issues[id]?.labels ?? []), ...names(labels), ...names(add)].filter((l) => !names(gone).includes(l)) };
  send(shown(id), n ? 200 : 201);
});
process.stdin.resume().on('end', () => process.exit());
server.listen(0, '127.0.0.1', () => console.log(server.address().port));`;

// Runs fn with GITLAB_HOST naming such a server that holds state; writes reads what it was sent so far.
export async function withGitlab(state: State, fn: (writes: () => Promise<Write[]>) => unknown): Promise<void> {
  const child = spawn(process.execPath, ['-e', SERVER, JSON.stringify(state)], { stdio: ['pipe', 'pipe', 'inherit'] });
  const kept = { GITLAB_HOST: process.env['GITLAB_HOST'], GITLAB_TOKEN: process.env['GITLAB_TOKEN'] };
  try {
    const [port] = await Promise.race([once(child.stdout, 'data'), once(child, 'exit').then(() => { throw new Error('the fake GitLab ended before it listened'); })]) as [Buffer];
    const host = `http://127.0.0.1:${String(port).trim()}`;
    Object.assign(process.env, { GITLAB_HOST: host, GITLAB_TOKEN: 'test-token' });
    await fn(async () => await (await fetch(`${host}/writes`)).json() as Write[]);
  } finally {
    child.kill();
    for (const [name, value] of Object.entries(kept)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
}
