import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { parses, setup } from './fixtures.mts';

test('answer: its arguments, and the wrong ones refused', async () => {
  await parses([
    [['answer', 'o/r#5', 'b'], { name: 'answer', target: 'o/r#5', letter: 'B' }],
    [['answer', 'o/r#5', 'A', 'go ahead'], { name: 'answer', target: 'o/r#5', letter: 'A', text: 'go ahead' }],
    [['answer', 'o/r#5', 'c', '--question', '7000000001'], { name: 'answer', target: 'o/r#5', letter: 'C', question: '7000000001' }],
    [['answer', '--question', 'IC_1', 'o/r#5', 'd', 'note'], { name: 'answer', target: 'o/r#5', letter: 'D', text: 'note', question: 'IC_1' }],
    [['answer', 'o/r#5', 'B', '--', '- start'], { name: 'answer', target: 'o/r#5', letter: 'B', text: '- start' }],
  ], [
    ['answer'], ['answer', 'o/r#5'], ['answer', 'o/r', 'A'], ['answer', 'o/r#5', 'E'], ['answer', 'o/r#5', 'AB'],
    ['answer', 'o/r#5', 'A', '--dry-run'], ['answer', 'o/r#5', 'A', '--question'], ['answer', 'o/r#5', 'A', '--question', '--dry-run'],
    ['answer', 'o/r#5', 'A', '--question', '1', '--question', '2'], ['answer', 'o/r#5', 'A', 'one', 'two']
  ]);
});

// Stateful fake gh for `cedarloom answer` through the GitHub issue provider: serves GraphQL reads (including backward pagination
// pages) from items.json and appends each comment gh issue or pr comment posts to both items.json and gh.log so a repeat answer sees the posted comment on its next read.
function answering(items: object, viewer = 'owner', user = '{}\n') {
  const { home, cli } = setup(user);
  const store = join(home, 'items.json');
  writeFileSync(store, JSON.stringify(items));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), `#!${process.execPath}
const { appendFileSync, readFileSync, writeFileSync } = require('node:fs');
const args = process.argv.slice(2);
const field = (name) => args.find((a) => a.startsWith(name + '='))?.slice(name.length + 1);
const store = ${JSON.stringify(store)};
const items = JSON.parse(readFileSync(store, 'utf8'));
if (args[0] === 'api' && args[1] === 'graphql') {
  const key = field('owner') + '/' + field('name') + '#' + field('n');
  const query = field('query') || '';
  const before = field('before');
  const entry = items[key];
  if (!entry) {
    console.log(JSON.stringify({ data: { viewer: { login: ${JSON.stringify(viewer)} }, repository: null } }));
    process.exit(0);
  }
  if (before && query.includes('comments(last: 100, before:')) {
    const page = (entry.commentPages || {})[before] || { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [] };
    console.log(JSON.stringify({ data: { repository: { issueOrPullRequest: { comments: page } } } }));
    process.exit(0);
  }
  if (before && query.includes('timelineItems(')) {
    const page = (entry.timelinePages || {})[before] || { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [] };
    console.log(JSON.stringify({ data: { repository: { issueOrPullRequest: { timelineItems: page } } } }));
    process.exit(0);
  }
  const { repo, permission = 'ADMIN', commentPages, timelinePages, ...item } = entry;
  console.log(JSON.stringify({ data: { viewer: { login: ${JSON.stringify(viewer)} }, repository: { nameWithOwner: repo, viewerPermission: permission, issueOrPullRequest: item } } }));
} else if ((args[0] === 'issue' || args[0] === 'pr') && args[1] === 'comment' && args[3] === '-R' && args[5] === '--body-file' && args[6] === '-') {
  const payload = { body: readFileSync(0, 'utf8') };
  const [n, , repo] = args.slice(2);
  const key = repo + '#' + n;
  const id = 'IC_posted_' + Date.now();
  const url = 'https://github.com/' + repo + '/issues/' + n + '#issuecomment-999';
  appendFileSync(${JSON.stringify(join(home, 'gh.log'))}, JSON.stringify({ path: 'repos/' + repo + '/issues/' + n + '/comments', kind: args[0], body: payload.body }) + '\\n');
  if (items[key]) {
    items[key].comments.nodes.push({ id, fullDatabaseId: '999', url, createdAt: '2026-12-01T12:00:00Z', body: payload.body, author: { login: ${JSON.stringify(viewer)} }, authorAssociation: 'OWNER', userContentEdits: { pageInfo: { hasNextPage: false }, nodes: [] } });
    writeFileSync(store, JSON.stringify(items));
  }
  console.log(url);
} else {
  process.stderr.write('unexpected gh call: ' + args.join(' ') + '\\n');
  process.exit(1);
}
`, { mode: 0o755 });
  const calls = () => (existsSync(join(home, 'gh.log')) ? readFileSync(join(home, 'gh.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  // The tests may run in a worker's session: the command reads these to tell one.
  const person = { PATH: `${bin}${delimiter}${process.env['PATH']}`, CEDARLOOM_WORKER: '', ORCA_TERMINAL_HANDLE: '' };
  return { cli: cli.env(person), worker: (extra: NodeJS.ProcessEnv) => cli.env({ ...person, ...extra }), calls };
}

const AGENT_MARKER = '\n\n<!-- cedarloom: agent -->';
const prQuestion = (options = '- **A:** Use foo\n- **B:** Use bar (Recommended)\n\n**Recommended (B):** Matches the CLI.') =>
  `CedarLoom follow-up question:\n\n> Which name?\n\n${options}${AGENT_MARKER}`;
const answerComment = (id: string, dbId: string, at: string, body: string, author = 'owner', association = 'OWNER', editors: string[] = []) => ({
  id, fullDatabaseId: dbId, url: `https://github.com/acme/site/pull/1#issuecomment-${dbId}`, createdAt: at, body, author: author === null ? null : { login: author }, authorAssociation: association,
  userContentEdits: { pageInfo: { hasNextPage: false }, nodes: editors.map((login) => ({ editor: { __typename: 'User', login } })) },
});
const labelEvent = (type: string, at: string, name = 'cl:needs-human') => ({ kind: type, createdAt: at, label: { name } });
const answerPr = (over = {}) => ({
  repo: 'acme/site',
  permission: 'ADMIN',
  kind: 'PullRequest',
  id: 'PR_1',
  fullDatabaseId: '5001',
  url: 'https://github.com/acme/site/pull/1',
  state: 'OPEN',
  createdAt: '2026-12-01T09:00:00Z',
  body: 'PR body',
  author: { login: 'owner' },
  labels: { nodes: [{ name: 'cl:needs-human' }] },
  comments: {
    pageInfo: { hasPreviousPage: false, startCursor: null },
    nodes: [answerComment('IC_1', '7000000001', '2026-12-01T10:00:00Z', prQuestion())],
  },
  reviews: { nodes: [] },
  timelineItems: {
    pageInfo: { hasPreviousPage: false, startCursor: null },
    nodes: [labelEvent('LabeledEvent', '2026-12-01T10:00:01Z')],
  },
  ...over,
});

test('cli: answer refuses a stale question, an unknown option or a removed needs-human label and posts nothing', () => {
  const twoQuestions = answerPr({
    comments: {
      pageInfo: { hasPreviousPage: false, startCursor: null },
      nodes: [
        answerComment('IC_old', '7000000001', '2026-12-01T10:00:00Z', prQuestion('- **A:** Foo\n- **B:** Bar\n- **C:** Baz (Recommended)\n\n**Recommended (C):** First.')),
        answerComment('IC_new', '7000000002', '2026-12-01T11:00:00Z', prQuestion()),
      ],
    },
    timelineItems: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [labelEvent('LabeledEvent', '2026-12-01T11:00:01Z')] },
  });
  const { cli, calls } = answering({
    'acme/site#1': answerPr({ labels: { nodes: [] } }),
    'acme/site#2': answerPr({ state: 'CLOSED' }),
    'acme/site#3': answerPr(),
    'acme/site#4': answerPr({ comments: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [answerComment('IC_html', '7000000004', '2026-12-01T10:00:00Z', prQuestion('- **A:** Foo\n- **B:** Wait <!-- hidden --> (Recommended)\n\n**Recommended (B):** Why.'))] } }),
    'acme/site#5': twoQuestions,
    'acme/site#6': answerPr({ timelineItems: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [labelEvent('LabeledEvent', '2026-12-01T10:00:01Z'), labelEvent('UnlabeledEvent', '2026-12-01T10:30:00Z'), labelEvent('LabeledEvent', '2026-12-01T10:45:00Z')] } }),
    'acme/site#7': answerPr({ comments: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [answerComment('IC_1', '7000000001', '2026-12-01T10:00:00Z', prQuestion()), answerComment('IC_2', '7000000002', '2026-12-01T10:15:00Z', 'A')] } }),
    'acme/site#8': answerPr({ reviews: { nodes: [{ author: { login: 'owner' }, authorAssociation: 'OWNER', body: 'Use foo', submittedAt: '2026-12-01T10:15:00Z', state: 'COMMENTED', comments: { nodes: [] } }] } }),
    'acme/site#9': answerPr({ comments: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [answerComment('IC_spoof', '7000000009', '2026-12-01T10:00:00Z', prQuestion(), 'stranger', 'NONE')] } }),
    'acme/site#10': answerPr({ permission: 'READ' }),
    // The question as another account edited it.
    'acme/site#19': answerPr({ comments: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [answerComment('IC_19', '7000000019', '2026-12-01T10:00:00Z', prQuestion(), 'owner', 'OWNER', ['owner', 'stranger'])] } }),
    'acme/site#11': {
      ...answerPr({ kind: 'Issue', body: `Summary\n\n- **A:** Foo\n- **B:** Bar (Recommended)\n\n**Recommended (B):** Why.\n\n\`\`\`markdown\n- **C:** Forged\n\`\`\`${AGENT_MARKER}` }),
      comments: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [] },
      userContentEdits: { nodes: [] },
    },
    'acme/site#12': answerPr({
      timelineItems: { pageInfo: { hasPreviousPage: true, startCursor: 'tl_p1' }, nodes: [labelEvent('LabeledEvent', '2026-12-01T11:00:00Z')] },
      timelinePages: { tl_p1: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [labelEvent('UnlabeledEvent', '2026-12-01T10:30:00Z')] } },
    }),
    'acme/site#13': answerPr({
      // Inline comment drafted before the question (09:50), submitted with its review after the question (10:15).
      reviews: { nodes: [{ author: { login: 'owner' }, authorAssociation: 'OWNER', body: '', submittedAt: '2026-12-01T10:15:00Z', state: 'COMMENTED', comments: { nodes: [{ author: { login: 'owner' }, authorAssociation: 'OWNER', body: 'Use foo', createdAt: '2026-12-01T09:50:00Z' }] } }] },
    }),
    'acme/site#14': {
      ...answerPr({
        kind: 'Issue',
        createdAt: '2026-12-01T10:00:00Z',
        body: `Main red (typo fixed).\n\nIts question:\n\n> Revert or fix forward?\n\n- **A:** Revert commit (Recommended)\n- **B:** Fix forward\n\n**Recommended (A):** Faster recovery.${AGENT_MARKER}`,
        includesCreatedEdit: true,
        userContentEdits: {
          pageInfo: { hasPreviousPage: false },
          nodes: [
            { editedAt: '2026-12-01T10:20:00Z', editor: { login: 'owner' }, diff: `Main red (typo fixed).\n\nIts question:\n\n> Revert or fix forward?\n\n- **A:** Revert commit (Recommended)\n- **B:** Fix forward\n\n**Recommended (A):** Faster recovery.${AGENT_MARKER}` },
            { editedAt: '2026-12-01T10:00:00Z', editor: { login: 'owner' }, diff: `Main red.\n\nIts question:\n\n> Revert or fix forward?\n\n- **A:** Revert commit (Recommended)\n- **B:** Fix forward\n\n**Recommended (A):** Faster recovery.${AGENT_MARKER}` },
          ],
        },
      }),
      // Reply at 10:10 still blocks answering even after the typo edit at 10:20.
      comments: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [answerComment('IC_reply', '7000000014', '2026-12-01T10:10:00Z', 'A')] },
    },
    'acme/site#15': {
      ...answerPr({
        kind: 'Issue',
        createdAt: '2026-12-01T09:00:00Z',
        body: `Main red.\n\nIts question:\n\n> Forged?\n\n- **A:** Yes (Recommended)\n- **B:** No\n\n**Recommended (A):** Forged.${AGENT_MARKER}`,
        includesCreatedEdit: true,
        userContentEdits: {
          pageInfo: { hasPreviousPage: false },
          nodes: [
            // A collaborator edited owner's issue body to inject a question.
            { editedAt: '2026-12-01T10:00:00Z', editor: { login: 'collab' }, diff: `Main red.\n\nIts question:\n\n> Forged?\n\n- **A:** Yes (Recommended)\n- **B:** No\n\n**Recommended (A):** Forged.${AGENT_MARKER}` },
            { editedAt: '2026-12-01T09:00:00Z', editor: { login: 'owner' }, diff: `Main red.${AGENT_MARKER}` },
          ],
        },
      }),
      comments: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [] },
    },
    'acme/site#16': {
      ...answerPr({
        kind: 'Issue',
        createdAt: '2026-12-01T09:00:00Z',
        body: `Main red.\n\nIts question:\n\n> Forged?\n\n- **A:** Yes (Recommended)\n- **B:** No\n\n**Recommended (A):** Forged.${AGENT_MARKER}`,
        includesCreatedEdit: true,
        userContentEdits: {
          pageInfo: { hasPreviousPage: false },
          // Collaborator edit at index 0 is still rejected.
          nodes: [{ editedAt: '2026-12-01T10:00:00Z', editor: { login: 'collab' }, diff: `Main red.\n\nIts question:\n\n> Forged?\n\n- **A:** Yes (Recommended)\n- **B:** No\n\n**Recommended (A):** Forged.${AGENT_MARKER}` }],
        },
      }),
      comments: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [] },
    },
    'acme/site#17': {
      ...answerPr({
        kind: 'Issue',
        createdAt: '2026-12-01T09:00:00Z',
        body: `Main red.\n\nIts question:\n\n> Redacted?\n\n- **A:** Yes (Recommended)\n- **B:** No\n\n**Recommended (A):** Why.${AGENT_MARKER}`,
        includesCreatedEdit: true,
        userContentEdits: {
          pageInfo: { hasPreviousPage: false },
          // Redacted edit diff fails closed.
          nodes: [
            { editedAt: '2026-12-01T10:20:00Z', editor: { login: 'owner' }, diff: `Main red.\n\nIts question:\n\n> Redacted?\n\n- **A:** Yes (Recommended)\n- **B:** No\n\n**Recommended (A):** Why.${AGENT_MARKER}` },
            { editedAt: '2026-12-01T10:00:00Z', editor: { login: 'owner' }, diff: null },
          ],
        },
      }),
      comments: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [] },
    },
    'acme/site#18': {
      ...answerPr({
        kind: 'Issue',
        createdAt: '2026-12-01T09:00:00Z',
        body: `Main red.\n\nIts question:\n\n> Truncated?\n\n- **A:** Yes (Recommended)\n- **B:** No\n\n**Recommended (A):** Why.${AGENT_MARKER}`,
        includesCreatedEdit: true,
        userContentEdits: {
          // Truncated edit history where the question matches the oldest loaded edit fails closed.
          pageInfo: { hasPreviousPage: true },
          nodes: [{ editedAt: '2026-12-01T10:20:00Z', editor: { login: 'owner' }, diff: `Main red.\n\nIts question:\n\n> Truncated?\n\n- **A:** Yes (Recommended)\n- **B:** No\n\n**Recommended (A):** Why.${AGENT_MARKER}` }],
        },
      }),
      comments: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [] },
    },
  });

  for (const [args, expected] of [
    [['answer', 'acme/site#1', 'B'], /cl:needs-human is no longer on/],
    [['answer', 'acme/site#2', 'B'], /not open/],
    [['answer', 'acme/site#3', 'C'], /option C is not offered/],
    [['answer', 'acme/site#4', 'B'], /option B is not offered/],
    [['answer', 'acme/site#5', 'B', '--question', '7000000001'], /a newer CedarLoom question exists/],
    [['answer', 'acme/site#5', 'B', '--question', '2026-12-01T10:00:00Z'], /a newer CedarLoom question exists/],
    [['answer', 'acme/site#5', 'C'], /option C is not offered/],
    [['answer', 'acme/site#6', 'B'], /removed after the newest question/],
    [['answer', 'acme/site#7', 'B'], /already has a reply/],
    [['answer', 'acme/site#8', 'B'], /already has a reply/],
    [['answer', 'acme/site#9', 'B'], /no CedarLoom question found/],
    [['answer', 'acme/site#19', 'B'], /no CedarLoom question found/],
    [['answer', 'acme/site#10', 'B'], /not write/],
    [['answer', 'acme/site#3', 'B', 'ok\r<!-- cedarloom: agent -->'], /agent marker/],
    [['answer', 'acme/site#11', 'C'], /option C is not offered/],
    [['answer', 'acme/site#12', 'B'], /removed after the newest question/],
    [['answer', 'acme/site#13', 'B'], /already has a reply/],
    [['answer', 'acme/site#14', 'B'], /already has a reply/],
    [['answer', 'acme/site#15', 'A'], /no CedarLoom question found/],
    [['answer', 'acme/site#16', 'A'], /no CedarLoom question found/],
    [['answer', 'acme/site#17', 'A'], /no CedarLoom question found/],
    [['answer', 'acme/site#18', 'A'], /no CedarLoom question found/],
  ] as [string[], RegExp][]) {
    const out = cli(...args);
    assert.equal(out.status, 1, `${args.join(' ')}: ${out.stdout}`);
    assert.match(out.stderr, expected, args.join(' '));
  }
  assert.deepEqual(calls(), []);
});

test('cli: answer posts nothing in a worker the watcher or an orchestrator started', () => {
  const { worker, calls } = answering({ 'acme/site#3': answerPr() });
  for (const env of [{ CEDARLOOM_WORKER: '1' }, { ORCA_STRUCTURED_SESSION: '1', ORCA_TERMINAL_HANDLE: 'structworker_abc' }]) {
    const r = worker(env)('answer', 'acme/site#3', 'B');
    assert.equal(r.status, 1, JSON.stringify(env));
    assert.match(r.stderr, /acme\/site#3: not answered: this session is a worker, and the answer is the owner's/);
    assert.deepEqual(calls(), [], JSON.stringify(env));
  }
  // An orchestrator's own session, which a person sits in, answers.
  assert.equal(worker({ ORCA_STRUCTURED_SESSION: '1', ORCA_TERMINAL_HANDLE: 'term_abc' })('answer', 'acme/site#3', 'B').status, 0);
});

test('cli: answer posts the letter and optional text once as the owner on pull requests and issues', () => {
  const { cli, calls } = answering({
    'acme/site#20': answerPr({
      // A pending draft review does not block answering.
      reviews: { nodes: [{ author: { login: 'owner' }, authorAssociation: 'OWNER', body: 'draft', submittedAt: null, state: 'PENDING', comments: { nodes: [] } }] },
    }),
    'acme/site#21': answerPr({
      comments: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [answerComment('IC_21', '7000000021', '2026-12-01T10:00:00Z', prQuestion())] },
    }),
    'acme/site#22': answerPr({
      // Question asked while cl:needs-human was already on (watch.mts:510).
      timelineItems: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [labelEvent('LabeledEvent', '2026-12-01T09:30:00Z')] },
    }),
    'acme/site#23': {
      ...answerPr({ kind: 'Issue', body: 'Regular issue', userContentEdits: { nodes: [] } }),
      comments: {
        pageInfo: { hasPreviousPage: false, startCursor: null },
        nodes: [answerComment('IC_23', '7000000023', '2026-12-01T10:00:00Z', `The build worker stopped, so it waits for you. To retry, remove \`cl:needs-human\`.\n\n> Which format?\n\n- **A:** JSON\n- **B:** YAML (Recommended)\n\n**Recommended (B):** Smaller.${AGENT_MARKER}`)],
      },
    },
    'acme/site#24': {
      ...answerPr({
        kind: 'Issue',
        createdAt: '2026-12-01T09:00:00Z',
        body: `Main red at abcdef1.\n\nIts question:\n\n> Revert or fix forward?\n\n- **A:** Revert commit (Recommended)\n- **B:** Fix forward\n\n**Recommended (A):** Faster recovery.${AGENT_MARKER}`,
        includesCreatedEdit: true,
        userContentEdits: {
          pageInfo: { hasPreviousPage: false },
          nodes: [
            { editedAt: '2026-12-01T10:30:00Z', editor: { login: 'owner' }, diff: `Main red at abcdef1.\n\nIts question:\n\n> Revert or fix forward?\n\n- **A:** Revert commit (Recommended)\n- **B:** Fix forward\n\n**Recommended (A):** Faster recovery.${AGENT_MARKER}` },
            { editedAt: '2026-12-01T09:00:00Z', editor: { login: 'owner' }, diff: `Main red at abcdef1. A CedarLoom fix worker starts.${AGENT_MARKER}` },
          ],
        },
      }),
      // Comment posted before the edit that introduced the question does not count as an answer.
      comments: {
        pageInfo: { hasPreviousPage: false, startCursor: null },
        nodes: [answerComment('IC_old', '7000000024', '2026-12-01T09:30:00Z', 'Looking at CI')],
      },
      timelineItems: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [labelEvent('LabeledEvent', '2026-12-01T09:00:01Z')] },
    },
    'acme/site#25': answerPr({
      comments: {
        pageInfo: { hasPreviousPage: true, startCursor: 'c_p1' },
        nodes: [answerComment('IC_chatter', '7000000099', '2026-12-01T10:10:00Z', 'Still watching', 'other', 'NONE')],
      },
      commentPages: {
        c_p1: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [answerComment('IC_25', '7000000025', '2026-12-01T10:00:00Z', prQuestion())] },
      },
      timelineItems: { pageInfo: { hasPreviousPage: true, startCursor: 't_p1' }, nodes: [labelEvent('LabeledEvent', '2026-12-01T10:05:00Z', 'bug')] },
      timelinePages: {
        t_p1: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [labelEvent('LabeledEvent', '2026-12-01T10:00:01Z', 'cl:needs-human')] },
      },
    }),
  });

  const first = cli('answer', 'acme/site#20', 'B');
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /acme\/site#20: answered B \(Use bar\)/);
  // A second call reads the posted answer back and refuses so the letter is posted once.
  const repeat = cli('answer', 'acme/site#20', 'B');
  assert.equal(repeat.status, 1);
  assert.match(repeat.stderr, /already has a reply/);

  assert.equal(cli('answer', 'acme/site#21', 'b', 'go ahead', '--question', '7000000021').status, 0);
  assert.equal(cli('answer', 'acme/site#22', 'a', 'line one\nline two').status, 0);
  assert.equal(cli('answer', 'acme/site#23', 'B', '--', '- keep it short').status, 0);
  assert.equal(cli('answer', 'acme/site#24', 'A').status, 0);
  assert.equal(cli('answer', 'acme/site#25', 'B').status, 0);

  assert.deepEqual(calls(), [
    { path: 'repos/acme/site/issues/20/comments', kind: 'pr', body: 'B' },
    { path: 'repos/acme/site/issues/21/comments', kind: 'pr', body: 'B. go ahead' },
    { path: 'repos/acme/site/issues/22/comments', kind: 'pr', body: 'A\n\nline one\nline two' },
    { path: 'repos/acme/site/issues/23/comments', kind: 'issue', body: 'B. - keep it short' },
    { path: 'repos/acme/site/issues/24/comments', kind: 'issue', body: 'A' },
    { path: 'repos/acme/site/issues/25/comments', kind: 'pr', body: 'B' },
  ]);
});

test('cli: answer looks for the needs-human label of the repository that providers.issueMap maps a tracker repository to', () => {
  const waiting = answerPr({ repo: 'o/tracker', kind: 'Issue', labels: { nodes: [{ name: 'wait' }] }, timelineItems: { pageInfo: { hasPreviousPage: false, startCursor: null }, nodes: [labelEvent('LabeledEvent', '2026-12-01T10:00:01Z', 'wait')] } });
  const user = { providers: { issueMap: { 'o/tracker': { issues: 'github', repo: 'o/code' } } }, repos: { 'o/code': { labels: { needsHuman: 'wait' } } } };
  const { cli, calls } = answering({ 'o/tracker#12': waiting }, 'owner', JSON.stringify(user));
  const out = cli('answer', 'o/tracker#12', 'B');
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(calls(), [{ path: 'repos/o/tracker/issues/12/comments', kind: 'issue', body: 'B' }]);
});
