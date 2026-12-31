// A fake Telegram and a fake gh for the chat tests: one bot, and the issue acme/app#7 with an open question. Imported before the watcher's
// modules, which read the state and config folders at their import.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import type { TestContext } from 'node:test';

const root = mkdtempSync(join(tmpdir(), 'chat-')), bin = join(root, 'bin'), store = join(root, 'issue.json'), posts = join(root, 'posts.jsonl');
process.env['XDG_STATE_HOME'] = join(root, 'state');
process.env['XDG_CONFIG_HOME'] = join(root, 'config');
process.env['PATH'] = `${bin}${delimiter}${process.env['PATH'] ?? ''}`;
// The tests may run in a worker's session.
for (const name of ['CEDARLOOM_WORKER', 'ORCA_TERMINAL_HANDLE']) delete process.env[name];
for (const dir of [bin, join(root, 'config', 'cedarloom'), join(root, 'state', 'cedarloom', 'watcher')]) mkdirSync(dir, { recursive: true });

export const TOKEN = '100200300:example-token-of-a-bot-for-tests', ACCOUNT = 4242;
export const TOKEN_FILE = join(root, 'token');
writeFileSync(TOKEN_FILE, `${TOKEN}\n`, { mode: 0o600 });
export const userConfig = join(root, 'config', 'cedarloom', 'cedarloom.json');
writeFileSync(userConfig, JSON.stringify({ repos: { 'acme/app': { workMode: 'active' } }, chat: { telegram: { token: { file: TOKEN_FILE }, account: String(ACCOUNT) } } }));

const login = { login: 'owner' };
const comment = (id: string, createdAt: string, body: string) => ({ id, fullDatabaseId: id.slice(3), url: `https://github.com/acme/app/issues/7#issuecomment-${id.slice(3)}`, createdAt, body, author: login, authorAssociation: 'OWNER', userContentEdits: { pageInfo: { hasNextPage: false }, nodes: [] } });
const page = (nodes: object[]) => ({ pageInfo: { hasPreviousPage: false, startCursor: null }, nodes });
// Puts question, with the options Use foo and Use bar, on the issue as its only comment.
export function ask(question = 'Which name?') {
  const body = `CedarLoom follow-up question:\n\n> ${question}\n\n- **A:** Use foo\n- **B:** Use bar (Recommended)\n\n**Recommended (B):** Matches the CLI.\n\n<!-- cedarloom: agent -->`;
  writeFileSync(store, JSON.stringify({
    kind: 'Issue', id: 'I_7', fullDatabaseId: '7', url: 'https://github.com/acme/app/issues/7', state: 'OPEN', createdAt: '2026-12-01T09:00:00Z', body: 'Rename it.', author: login, authorAssociation: 'OWNER',
    labels: { nodes: [{ name: 'cl:needs-human' }] }, comments: page([comment('IC_1', '2026-12-01T10:00:00Z', body)]), reviews: { nodes: [] }, userContentEdits: { pageInfo: { hasPreviousPage: false }, nodes: [] },
    timelineItems: page([{ kind: 'LabeledEvent', createdAt: '2026-12-01T10:00:01Z', label: { name: 'cl:needs-human' } }]),
  }));
  writeFileSync(posts, '');
}
writeFileSync(join(bin, 'gh'), `#!${process.execPath}
const { appendFileSync, readFileSync, writeFileSync } = require('node:fs');
const args = process.argv.slice(2), line = args.join(' '), store = ${JSON.stringify(store)}, posts = ${JSON.stringify(posts)};
const post = (row) => appendFileSync(posts, JSON.stringify(row) + '\\n');
if (line.startsWith('api graphql ')) console.log(JSON.stringify({ data: { viewer: { login: 'owner' }, repository: { nameWithOwner: 'acme/app', viewerPermission: 'ADMIN', issueOrPullRequest: JSON.parse(readFileSync(store, 'utf8')) } } }));
else if (line.startsWith('issue comment 7 -R acme/app ')) {
  const body = readFileSync(0, 'utf8'), issue = JSON.parse(readFileSync(store, 'utf8'));
  post({ comment: body });
  issue.comments.nodes.push({ ...issue.comments.nodes[0], id: 'IC_2', createdAt: '2026-12-01T12:00:00Z', body });
  writeFileSync(store, JSON.stringify(issue));
  console.log('https://github.com/acme/app/issues/7#issuecomment-2');
}
else if (line.startsWith('issue create -R acme/app ')) { post({ title: args[args.indexOf('--title') + 1], body: readFileSync(0, 'utf8'), labels: args.includes('--label') }); if (line.includes('--title Lose the result')) process.kill(process.ppid, 'SIGKILL'); console.log('https://github.com/acme/app/issues/8'); }
else { console.error('unexpected call: ' + line); process.exit(1); }
`);
chmodSync(join(bin, 'gh'), 0o755);
ask();
// What reached the host.
export const posted = (): Record<string, unknown>[] => (existsSync(posts) ? readFileSync(posts, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>) : []);

type Sent = { chat_id: number; text: string; reply_markup?: { inline_keyboard: { text: string; callback_data: string }[][] } };
// Answers the Bot API: updates are what getUpdates gives next, sent the messages the bot sent, calls each call's method.
export function telegramOf(t: TestContext) {
  const updates: object[] = [], sent: Sent[] = [], calls: string[] = [];
  let id = 500;
  t.mock.method(globalThis, 'fetch', async (url: string, init: { body: string }) => {
    const method = url.replace(`https://api.telegram.org/bot${TOKEN}/`, ''), body = JSON.parse(init.body);
    calls.push(method);
    if (method === 'sendMessage') sent.push(body);
    return Response.json({ ok: true, result: method === 'getUpdates' ? updates.splice(0) : method === 'getMe' ? { id: 100200300, username: 'example_bot' } : true });
  });
  const from = (account: number) => ({ id: account, is_bot: false }), chatOf = (account: number, group: boolean) => (group ? { id: -100, type: 'group' } : { id: account, type: 'private' });
  return {
    updates, sent, calls,
    text: (text: string, account = ACCOUNT, group = false, more = {}) => updates.push({ update_id: id++, message: { message_id: id, from: from(account), chat: chatOf(account, group), text, ...more } }),
    tap: (data: string, account = ACCOUNT, group = false) => updates.push({ update_id: id++, callback_query: { id: `tap-${id}`, from: from(account), message: { message_id: 9, chat: chatOf(account, group) }, data } }),
  };
}
