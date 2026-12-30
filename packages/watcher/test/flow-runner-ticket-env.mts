// flow-runner-env.mts with issue 1 of o/r, or of the outside tracker o/tracker, as a ticket that keeps what gh writes to it, and a fake claude for the triage's calls.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { gitProgram } from '@cedarloom/shared/git';
import { SKILLS } from '../../shared/test/bundled.mts';
import { gitAt } from '../../shared/test/git-repo.mts';
import { AGENT_LINE, clone, flowWorktree, gh, jobs, n as clones, openFlowRuns, poll, root, status, watched } from './flow-runner-env.mts';

process.env['CEDARLOOM_SKILLS_DIR'] = SKILLS;
type Ticket = { title: string; body: string; labels: string[]; comments: { author: string; body: string; at: string }[]; events: { event: string; label: string; at: string }[]; refuse?: string | undefined; loses?: string; editor?: string; renamer?: string };
const file = join(root, 'ticket.json'), answers = join(root, 'triage-answers.json'), asked = join(root, 'triage-prompts.json');
export const ticket = (): Ticket => JSON.parse(readFileSync(file, 'utf8'));
const save = (t: Ticket) => writeFileSync(file, JSON.stringify(t));
export const change = (over: Partial<Ticket>) => save({ ...ticket(), ...over });
// The text of the last comment, without its agent line.
export const lastComment = () => ticket().comments.at(-1)?.body.replace(AGENT_LINE, '').trim() ?? '';

const bin = join(root, 'ticket-bin');
mkdirSync(bin);
// refuse: a call whose arguments hold it fails, as a tracker that is down. loses: a label that is off again as soon as it is set. editor, renamer: who changed the ticket's body or title besides its author.
writeFileSync(join(bin, 'gh'), `#!${process.execPath}
const { execFileSync } = require('node:child_process');
const { readFileSync, writeFileSync } = require('node:fs');
const args = process.argv.slice(2), line = args.join(' '), file = ${JSON.stringify(file)};
const t = JSON.parse(readFileSync(file, 'utf8')), now = new Date().toISOString(), save = () => writeFileSync(file, JSON.stringify(t));
const out = (v) => console.log(JSON.stringify(v));
const input = () => readFileSync(0, 'utf8');
if (t.refuse && line.includes(t.refuse)) { console.error('HTTP 502'); process.exit(1); }
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const path = 'repos/' + (line.includes('o/tracker') ? 'o/tracker' : 'o/r') + '/issues/1';
const post = (c) => ({ author: c.author, association: 'OWNER', editors: [], body: c.body, at: c.at, url: 'https://github.com/o/r/issues/1' });
if (args[0] === 'api' && args[1] === path) out({ ...post({ author: 'me', body: t.body, at: '2026-12-01T00:00:00Z' }), number: 1, title: t.title, state: 'OPEN', labels: t.labels.map((name) => ({ name })), repo: 'o/r', pullRequest: false });
else if (args[0] === 'api' && args[1] === path + '/comments') t.comments.forEach((c) => out(post(c)));
else if (line.startsWith('api -i ' + path + '/events')) { console.log('HTTP/2.0 200 OK\\n'); out(t.events.length); t.events.forEach((e) => out({ ...e, actor: 'me' })); }
else if (line.startsWith('api -X POST ' + path + '/labels')) {
  const name = args.at(-1).replace('labels[]=', '');
  if (name !== t.loses && !t.labels.some((l) => same(l, name))) { t.labels.push(name); t.events.push({ event: 'labeled', label: name, at: now }); save(); }
} else if (line.startsWith('api -X DELETE ' + path + '/labels/')) {
  const name = decodeURIComponent(args.at(-1).split('/labels/')[1]);
  if (!t.labels.some((l) => same(l, name))) { console.error('HTTP 404'); process.exit(1); }
  t.labels = t.labels.filter((l) => !same(l, name)); t.events.push({ event: 'unlabeled', label: name, at: now }); save();
} else if (line.startsWith('issue comment 1 ')) { t.comments.push({ author: 'me', body: input(), at: now }); save(); }
else if (line.startsWith('issue edit 1 ')) { t.title = args[args.indexOf('--title') + 1]; t.body = input(); save(); }
else if (line.includes('closedByPullRequestsReferences')) out({ data: { repository: { issue: { state: 'OPEN', title: t.title, body: t.body, createdAt: now, updatedAt: now, labels: { nodes: t.labels.map((name) => ({ name })) }, closedByPullRequestsReferences: { nodes: [] } } } } });
else if (line.includes('issueOrPullRequest') && line.includes('userContentEdits(first')) out({ data: { repository: { issueOrPullRequest: { userContentEdits: { pageInfo: { hasNextPage: false }, nodes: t.editor ? [{ editor: { login: t.editor } }] : [] }, timelineItems: { pageInfo: { hasNextPage: false }, nodes: t.renamer ? [{ actor: { login: t.renamer } }] : [] } } } } });
else if (args[0] === 'api' && args[1] === 'users/me') out({ id: 7, login: 'me' });
else if (args[0] === 'api' && args[1] === 'repos/o/r/collaborators/me/permission') out({ permission: 'admin' });
else execFileSync(${JSON.stringify(join(root, 'gh-bin', 'gh'))}, args, { stdio: 'inherit' });
`, { mode: 0o755 });
writeFileSync(join(bin, 'claude'), `#!${process.execPath}
const { readFileSync, writeFileSync } = require('node:fs');
const read = (f) => JSON.parse(readFileSync(f, 'utf8'));
const prompts = read(${JSON.stringify(asked)}), answers = read(${JSON.stringify(answers)});
writeFileSync(${JSON.stringify(asked)}, JSON.stringify([...prompts, readFileSync(0, 'utf8')]));
console.log(JSON.stringify({ result: answers[prompts.length] ?? 'no answer left' }));
`, { mode: 0o755 });
process.env['PATH'] = `${bin}${delimiter}${process.env['PATH']}`;

// A new ticket with labels and body, gh's other answers ctl, and the triage's answers, one per call.
export function setTicket(labels: string[], { body = 'Fix the title of the start page.', ctl = {}, triage = [] }: { body?: string; ctl?: object; triage?: (object | string)[] } = {}) {
  gh(ctl);
  save({ title: 'x', body, labels, comments: [], events: [] });
  writeFileSync(asked, '[]');
  writeFileSync(answers, JSON.stringify(triage.map((a) => (typeof a === 'string' ? a : JSON.stringify([{ ticket: 1, ...a }])))));
}
export const prompts = (): string[] => JSON.parse(readFileSync(asked, 'utf8'));
// The owner's acts on the ticket, each after everything before it.
const after = () => new Date(Date.now() + 1000).toISOString();
export const reply = (body: string) => change({ comments: [...ticket().comments, { author: 'me', body, at: after() }] });
export const lift = (label: string) => change({ labels: ticket().labels.filter((l) => l !== label), events: [...ticket().events, { event: 'unlabeled', label, at: after() }] });

// Ends the worker of the run's open step, which a poll starts, with draft as the ticket it drafted and summary, after meanwhile; gives its brief.
export async function work(runId: string, draft: object | null, summary: string, meanwhile?: () => void): Promise<string> {
  await poll();
  meanwhile?.();
  const { job } = jobs().findLast((j) => j.flow?.run === runId && !j.handled)!;
  if (draft) writeFileSync(join(flowWorktree(runId), '.cedarloom', 'draft.json'), JSON.stringify({ ticket: draft }));
  const brief = readFileSync(join(root, `brief-${job}`), 'utf8');
  status(job, { status: 'done', result: { summary, reason: null } });
  await poll();
  return brief;
}

// Runs fn with flow as the user config's.
export async function withFlow<T>(flow: object, fn: () => Promise<T>): Promise<T> {
  const user = join(root, 'config', 'cedarloom', 'cedarloom.json'), kept = readFileSync(user, 'utf8');
  writeFileSync(user, JSON.stringify({ ...JSON.parse(kept), sandbox: 'none', flow }));
  try { return await fn(); } finally { writeFileSync(user, kept); }
}
// The run a poll starts of the ticket, which its owner marked ready. The watched clone's origin, an SSH alias that names o/r, reaches a
// repository of one commit here through a fake ssh.
export async function startReady(): Promise<string> {
  const { title, body, labels } = ticket(), at = '2026-12-01T00:00:00Z', ssh = join(root, 'fake-ssh'), own = gitAt(watched);
  gh({ answers: [
    ['issue list -R o/r --label cl:ready-for-agent ', [{ number: 1, title, labels: labels.map((name) => ({ name })), createdAt: at, updatedAt: at, body }]],
    ['issues/1/timeline', { event: 'labeled', label: 'cl:ready-for-agent', actor: 'me', at }],
  ] });
  clone();
  writeFileSync(ssh, `#!/bin/sh\nexec '${gitProgram()}' upload-pack '${join(root, `origin-${clones}`)}'\n`, { mode: 0o755 });
  Object.assign(process.env, { GIT_SSH_COMMAND: ssh, GIT_SSH_VARIANT: 'simple' });
  own('remote', 'set-url', 'origin', 'ghalias:o/r.git');
  try { await poll(); } finally {
    own('remote', 'set-url', 'origin', 'https://github.com/o/r.git');
    delete process.env['GIT_SSH_COMMAND'];
    delete process.env['GIT_SSH_VARIANT'];
    gh({});
  }
  const run = openFlowRuns().find((r) => r.issue === 1);
  if (!run) throw new Error('the poll started no run of the ticket');
  return run.runId;
}
