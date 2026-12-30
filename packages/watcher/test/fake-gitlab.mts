// A GitLab API of the project o/r, and of others by name, in a process of its own, as the providers wait for each answer: it keeps the issues,
// their blockers and the notes it is sent as they are, and logs each write, one of another project than o/r with its name before the path. me
// added each label. It fails the writes of a path that holds refuse once, refuses every blocker with noLinks, and ends with the test's process.
// A glab that asks it stands first in PATH meanwhile.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

export type Write = { method: string; path: string; body: Record<string, string> };
// Private without a visibility; access: me's access level in it, 40 (Maintainer) without one.
export type Project = { visibility?: string; access?: number };
type State = { issues: Record<number, { title: string; description: string; labels?: string[] }>; projects?: Record<string, Project>; refuse?: string; noLinks?: true };

const SERVER = `const { createServer } = require('node:http');
const { issues, projects, ...ctl } = JSON.parse(process.argv[1]), writes = [], at = '2026-12-01T00:00:00Z';
const known = Object.entries({ 'o/r': {}, ...projects }).map(([repo, p], i) => ({ repo, id: i + 1, visibility: 'private', access: 40, issues: repo === 'o/r' ? issues : {}, notes: {}, links: {}, ...p }));
let refuse = ctl.refuse;
const shown = (p, n) => ({ iid: Number(n), project_id: p.id, state: 'opened', labels: [], author: { username: 'me' }, created_at: at, updated_at: at, web_url: 'http://' + server.address().address + ':' + server.address().port + '/' + p.repo + '/-/issues/' + n, ...p.issues[n] });
const read = (p, path, n) => {
  if (!path) return { path_with_namespace: p.repo, visibility: p.visibility };
  if (path.startsWith('/members/')) return { username: 'me', state: 'active', access_level: p.access };
  if (path.endsWith('/notes')) return p.notes[n] ?? [];
  if (path.endsWith('/links')) return (p.links[n] ?? []).map(([id, iid]) => ({ ...shown(known[id - 1], iid), link_type: 'is_blocked_by' }));
  if (path.endsWith('/resource_label_events')) return shown(p, n).labels.map((name) => ({ action: 'add', label: { name }, user: { username: 'me' }, created_at: at }));
  if (path === '/issues') return Object.keys(p.issues).map((i) => shown(p, i));
  return path === '/issues/' + n ? shown(p, n) : [];
};
const server = createServer(async (req, res) => {
  let text = '';
  for await (const chunk of req) text += chunk;
  const send = (value, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
  if (req.url === '/writes') return send(writes);
  const url = req.url.split('?')[0].replace('/api/v4', ''), body = text ? JSON.parse(text) : {};
  if (url.endsWith('/graphql')) return send({ data: { project: { issue: { notes: { pageInfo: { hasNextPage: false }, nodes: [] } } } } });
  if (url === '/user') return send({ username: 'me' });
  if (url === '/users') return send([{ id: 1, username: 'me' }]);
  const [, name = '', path = ''] = /^\\/projects\\/([^/]+)(.*)$/.exec(url) ?? [], p = known.find((k) => k.repo === decodeURIComponent(name)), n = /^\\/issues\\/(\\d+)/.exec(path)?.[1];
  if (!p) return send({ message: '404 Project Not Found' }, 404);
  if (req.method === 'GET') return send(read(p, path, n));
  if (refuse && path.includes(refuse)) { refuse = undefined; return send({ message: 'down' }, 502); }
  if (ctl.noLinks && path.endsWith('/links')) return send({ message: '403 Forbidden' }, 403);
  writes.push({ method: req.method, path: (p.repo === 'o/r' ? '' : p.repo) + path, body });
  if (path === '/labels') return send({ name: body.name }, 201);
  if (path.endsWith('/notes')) { const notes = (p.notes[n] ??= []); notes.push({ id: notes.length + 1, system: false, author: { username: 'me' }, created_at: at, body: body.body }); return send(notes.at(-1), 201); }
  if (path.endsWith('/links')) { (p.links[n] ??= []).push([Number(body.target_project_id), Number(body.target_issue_iid)]); return send({}, 201); }
  const id = n ?? Object.keys(p.issues).length + 1;
  const { labels, add_labels: add, remove_labels: gone, ...change } = body, names = (list) => (list ? list.split(',') : []);
  p.issues[id] = { ...p.issues[id], ...change, labels: [...(p.issues[id]?.labels ?? []), ...names(labels), ...names(add)].filter((l) => !names(gone).includes(l)) };
  send(shown(p, id), n ? 200 : 201);
});
process.stdin.resume().on('end', () => process.exit());
server.listen(0, '127.0.0.1', () => console.log(server.address().port));`;
const GLAB = `#!${process.execPath}
fetch(process.env.GITLAB_HOST + '/api/v4/' + process.argv.at(-1)).then(async (res) => {
  if (res.ok) return process.argv.includes('ndjson') ? (await res.json()).forEach((item) => console.log(JSON.stringify(item))) : console.log(await res.text());
  console.error('glab: failed (HTTP ' + res.status + ')');
  process.exitCode = 1;
});
`;

// Runs fn with GITLAB_HOST naming such a server that holds state; writes reads what it was sent so far.
export async function withGitlab(state: State, fn: (writes: () => Promise<Write[]>) => unknown): Promise<void> {
  const child = spawn(process.execPath, ['-e', SERVER, JSON.stringify(state)], { stdio: ['pipe', 'pipe', 'inherit'] });
  const kept = { GITLAB_HOST: process.env['GITLAB_HOST'], GITLAB_TOKEN: process.env['GITLAB_TOKEN'], PATH: process.env['PATH'] };
  const bin = mkdtempSync(join(tmpdir(), 'fake-glab-'));
  writeFileSync(join(bin, 'glab'), GLAB, { mode: 0o755 });
  try {
    const [port] = await Promise.race([once(child.stdout, 'data'), once(child, 'exit').then(() => { throw new Error('the fake GitLab ended before it listened'); })]) as [Buffer];
    const host = `http://127.0.0.1:${String(port).trim()}`;
    Object.assign(process.env, { GITLAB_HOST: host, GITLAB_TOKEN: 'test-token', PATH: `${bin}${delimiter}${kept.PATH}` });
    await fn(async () => await (await fetch(`${host}/writes`)).json() as Write[]);
  } finally {
    child.kill();
    for (const [name, value] of Object.entries(kept)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
}
