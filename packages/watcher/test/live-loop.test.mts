// The watcher's whole loop on a running Gitea, Forgejo and GitLab, there in a subgroup: the real watcher process with the plain session provider and a scripted agent
// in place of Claude Code, so no model runs. Three ready tickets go from pick to merged and closed: a plain one, one with cl:refine and
// one whose pull request gets a change request from a colleague. So does a queued ticket of an outside tracker (providers.issueMap), a
// repository on each of the hosts given. Runs with the live contract suite (.github/scripts/live-hosts.mjs), where
// CEDARLOOM_LIVE_<NAME>_HOST and CEDARLOOM_LIVE_<NAME>_TOKEN name a host; it skips the others.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { ISSUE_PROVIDERS } from '@cedarloom/contracts/tracker';
import { gitProgram } from '@cedarloom/shared/git';
import { hosted } from '../../providers/src/registry.mts';
import { HOSTS, type Project } from '../../providers/test/live-hosts.mts';
import { testFolder } from '../../shared/test/temp.mts';

// GitLab answers slower and closes an issue in the background.
const POLL_MS = 3_000, limitMs = (name: string) => (name === 'gitlab' ? 4 : 5) * 60_000;
const LOOP = new URL('../src/poll/loop.mts', import.meta.url).href;
const SKILLS = fileURLToPath(new URL('../../../plugins/cedarloom-skills', import.meta.url));
const RISK = ['Alignment: low - as asked.', 'Impact: low - one file.', 'Verification: low - a test.', 'Door: two-way - a revert.', 'Error detection: low - the test.'];
const ASKED = 'Please add a second line.';
const numberOf = (url: string) => Number(/\/(\d+)$/.exec(url)?.[1]);

// The agent: does what the brief of its step asks for and logs which one it got. A build writes a file named after its issue, a
// follow-up adds a line to it only where the brief quotes the change request, and pushes as its brief says. An outside tracker's issue
// has no closing line: the watcher closes it.
const agent = (log: string) => `#!${process.execPath}
const { execFileSync } = require('node:child_process');
const { appendFileSync, existsSync, readFileSync, writeFileSync } = require('node:fs');
if (process.argv.includes('--version')) { console.log('99.0.0 (Claude Code)'); process.exit(0); }
if (process.argv.includes('plugin')) { console.log(JSON.stringify([{ id: 'cedarloom@cedarloom', enabled: true }])); process.exit(0); }
if (!existsSync('.cedarloom/brief.md')) process.exit(1);
const brief = readFileSync('.cedarloom/brief.md', 'utf8'), git = (...args) => execFileSync(${JSON.stringify(gitProgram())}, args, { stdio: ['ignore', 'pipe', 'inherit'] });
const commit = (file, text) => { appendFileSync(file, text); git('add', file); git('commit', '-qm', 'feat: write ' + file); };
const issue = /#(\\d+)/.exec(brief)?.[1], step = /^# CedarLoom flow run \\S+: step (\\S+)/.exec(brief)?.[1] ?? (brief.startsWith('# CedarLoom follow-up') ? 'follow-up' : 'unknown');
appendFileSync(${JSON.stringify(log)}, step + ' ' + issue + '\\n');
let result = { summary: 'Did ' + step, reason: null };
if (step === 'refine') writeFileSync('.cedarloom/draft.json', JSON.stringify({ ticket: { title: 'Refined ticket', body: 'Goal: add the refined file.', risk: 'low' } }));
else if (step === 'build') {
  commit('ticket-' + issue + '.txt', 'one\\n');
  writeFileSync('.cedarloom/pull-request.json', JSON.stringify({ title: 'feat: write ticket ' + issue, fields: { summary: 'Adds the file.', closes: [/Closes (\\S+#\\d+)/.exec(brief)?.[1] ?? 'none'], done: [{ status: 'met', item: 'The file is there', evidence: 'its commit' }], risk: 'Low: one file, a revert undoes it.', merge: ${JSON.stringify(RISK)} } }));
}
else if (step === 'follow-up' && brief.includes('> ${ASKED}')) {
  const branch = /, branch .([^\\x60]+)/.exec(brief)[1];
  commit('ticket-' + /\\/(\\d+)-/.exec(branch)[1] + '.txt', 'two\\n');
  git('push', 'origin', 'HEAD:refs/heads/' + branch);
} else result = { summary: null, reason: 'unexpected brief: ' + brief.split('\\n')[0] };
writeFileSync('.cedarloom/result.json', JSON.stringify(result));
console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'done' }));
`;

const NAMES = ['gitea', 'forgejo', 'gitlab'];
const variables = (name: string) => `CEDARLOOM_LIVE_${name.toUpperCase()}`;
const hostOf = (name: string) => ({ url: process.env[`${variables(name)}_HOST`]?.replace(/\/+$/, '') ?? '', token: process.env[`${variables(name)}_TOKEN`] ?? '' });
// Why a test that needs the named hosts is skipped, false where each is given.
const missing = (...names: string[]) => {
  const vars = names.filter((name) => !hostOf(name).url || !hostOf(name).token).map(variables);
  return vars.length ? `no instance given: set ${vars.map((v) => `${v}_HOST and ${v}_TOKEN`).join(', ')} (docs/providers/index.md)` : false;
};
// A test project on the named host, with its login in the variables the providers read.
const projectOn = (name: string) => {
  const { env } = ISSUE_PROVIDERS[name]!, { url, token } = hostOf(name);
  Object.assign(process.env, { [env.host]: url, [env.token(url)]: token });
  return HOSTS[name]!({ url, token });
};

// GitLab names no author of an issue as the repository's own, so its accounts are listed.
const trusting = (name: string, login: string) => (name === 'gitlab' ? { trustedAuthors: [login] } : {});

type Place = { project: Project; on: ReturnType<typeof hosted>['repository']; issues: ReturnType<typeof hosted>['issues']; asked: () => string };
// What a test adds to the loop: its providers and config keys, its queue, whether its tickets are closed, what a colleague does with a
// new head before its check, and what must hold at the end.
type Work = { providers?: object; config?: object; queue?: string[]; closed: () => boolean; review?: (pull: number, head: string) => Promise<void>; check: () => void };
// Runs the watcher on a test project of the named host until the tickets begin made are closed. Each new head gets its check from here,
// the host's CI, which the merge waits for.
async function loop(name: string, begin: (place: Place) => Work | Promise<Work>) {
  const root = testFolder(`live-loop-${name}-`), bin = join(root, 'bin'), config = join(root, 'config', 'cedarloom'), state = join(root, 'state', 'cedarloom', 'watcher'), clone = join(root, 'clone'), agentLog = join(root, 'agent.log');
  for (const dir of [bin, config, state]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(bin, 'claude'), agent(agentLog), { mode: 0o755 });
  writeFileSync(agentLog, '');
  process.env['GIT_CONFIG_GLOBAL'] = join(root, '.gitconfig');
  const { url, token } = hostOf(name), project = await projectOn(name), { repo } = project;
  const { repository: on, issues } = hosted({ repository: name, issues: name });
  let output = '';
  let watcher: ReturnType<typeof spawn> | undefined;
  try {
    writeFileSync(join(root, '.gitconfig'), `[user]\n\tname = t\n\temail = t@example.invalid\n[http "${url}/"]\n\textraHeader = Authorization: Basic ${Buffer.from(`${on.login()}:${token}`).toString('base64')}\n`);
    execFileSync(gitProgram()!, ['clone', '-q', on.cloneUrl(repo), clone], { stdio: 'pipe' });
    // Without a required check the watcher may merge a new head before the colleague's review is there.
    await project.forge!.requireCheck('build');
    const work = await begin({ project, on, issues, asked: () => readFileSync(agentLog, 'utf8') });
    writeFileSync(join(config, 'cedarloom.json'), JSON.stringify({ session: 'plain', sandbox: 'none', agents: ['claude'], providers: { repository: name, issues: name, ...work.providers }, repos: { [repo]: { workMode: 'active', path: clone, autonomy: { level: 'full' } } }, ...trusting(name, on.login()), ...work.config }));
    writeFileSync(join(state, 'queue.json'), JSON.stringify(work.queue ?? []));
    // A home that does not exist: the host check cannot read the machine and allows 2 workers, whatever its load.
    watcher = spawn(process.execPath, ['--input-type=module', '--eval', `await (await import(${JSON.stringify(LOOP)})).run('info', ${POLL_MS})`], {
      env: { ...process.env, PATH: `${bin}${delimiter}${process.env['PATH']}`, HOME: join(root, 'no-home'), XDG_CONFIG_HOME: join(root, 'config'), XDG_STATE_HOME: join(root, 'state'), XDG_DATA_HOME: join(root, 'data'), CEDARLOOM_SKILLS_DIR: SKILLS },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    for (const stream of [watcher.stdout!, watcher.stderr!]) stream.on('data', (chunk: Buffer) => { output += chunk.toString(); });
    const judged = new Set<string>();
    type Line = { id: number; name: string; status: string; ref: string; source: string };
    const raw = async <T,>(path: string) => (await (await fetch(`${url}/api/v4/projects/${encodeURIComponent(repo)}${path}`, { headers: { 'PRIVATE-TOKEN': token } })).json()) as T;
    const seen = new Map<number, string>();
    const show = async (n: number, note = '') => {
      const mr = await raw<{ id: number; state: string; detailed_merge_status: string; sha: string; prepared_at: string; head_pipeline: Line | null }>(`/merge_requests/${n}`);
      const pipelines = await raw<Line[]>(`/pipelines?sha=${mr.sha}`), statuses = await raw<Line[]>(`/repository/commits/${mr.sha}/statuses?all=true`);
      const line = (l: Line) => [l.id, l.name, l.status, l.ref, l.source].join(' ');
      const now = JSON.stringify({ id: mr.id, state: mr.state, merge: mr.detailed_merge_status, sha: mr.sha, prepared: mr.prepared_at, head: mr.head_pipeline && line(mr.head_pipeline), pipelines: pipelines.map(line), statuses: statuses.map(line) });
      if (note || seen.get(n) !== now) console.log(`DIAG ${new Date().toISOString()} ${repo}!${n} ${note} ${now}`);
      seen.set(n, now);
    };
    const heal = async () => {
      for (const { number, headRefOid } of on.pullRequests(repo, { state: 'open' })) {
        await show(number, 'stuck');
        await project.forge!.check(headRefOid, 'build', 'success');
        await sleep(15_000);
        await show(number, 'after a second success');
      }
    };
    for (const end = Date.now() + limitMs(name); !work.closed();) {
      if (Date.now() >= end) await heal();
      assert.ok(Date.now() < end, 'the tickets did not end in time');
      assert.equal(watcher.exitCode ?? watcher.signalCode, null, 'the watcher ended');
      assert.ok(!/flow run \S+ ended failed/.test(output), 'a flow run failed');
      for (const { number, headRefOid: head } of on.pullRequests(repo, { state: 'open' })) {
        if (judged.has(head)) continue;
        judged.add(head);
        await work.review?.(number, head);
        const from = new Date().toISOString();
        await project.forge!.check(head, 'build', 'success');
        await show(number, `check posted from ${from}`);
      }
      for (const n of seen.keys()) await show(n);
      await sleep(500);
    }
    work.check();
  } catch (e) {
    throw new Error(`${(e as Error).message}\nagent:\n${readFileSync(agentLog, 'utf8')}\nwatcher:\n${output}`, { cause: e });
  } finally {
    if (watcher?.exitCode === null && watcher.signalCode === null) { watcher.kill(); await once(watcher, 'exit'); }
    await project.remove();
  }
}

for (const name of NAMES) {
  for (const round of [1, 2, 3, 4, 5, 6, 7, 8]) test(`${round} ${name}: the watcher takes a plain ticket, one to refine and one with a colleague's change request from pick to merged and closed`, { skip: missing(name) }, () => loop(name, ({ project: { repo, forge }, on, issues, asked: steps }) => {
    const ticket = (title: string, labels: string[]) => numberOf(issues.create(repo, title, ['cl:ready-for-agent', ...labels], 'Goal: add one file.'));
    const plain = ticket('Plain', ['cl:risk:low']), refined = ticket('Thin', ['cl:refine']), changed = ticket('Changed', ['cl:risk:low']);
    const tickets = [plain, refined, changed];
    let asked = false;
    return {
      closed: () => tickets.every((n) => issues.view(repo, n).state === 'CLOSED'),
      // The colleague asks for changes on the first head and approves the one the follow-up leaves.
      review: async (number, head) => {
        // Each pull request here closes a ticket, which GitLab lists only once a background job read its text.
        let closes = on.closingIssues(repo, number);
        for (let left = 120; !closes.length; left--) { assert.ok(left > 0, `${repo}#${number} names no ticket it closes`); await sleep(500); closes = on.closingIssues(repo, number); }
        if (!closes.some((i) => i.number === changed)) return;
        if (!asked) {
          asked = true;
          await forge!.review(number, head, 'changes', ASKED);
        } else if (steps().includes('follow-up')) await forge!.review(number, head, 'approved', 'Thanks');
      },
      check: () => {
        for (const n of tickets) assert.deepEqual(issues.closing(repo, n)?.closedBy.map((p) => p.state), ['MERGED'], `#${n}`);
        assert.equal(issues.view(repo, refined).title, 'Refined ticket');
        assert.equal(on.rawFile(repo, `ticket-${plain}.txt`), 'one\n');
        assert.equal(on.rawFile(repo, `ticket-${changed}.txt`), 'one\ntwo\n');
      },
    };
  }));
  for (const tracker of NAMES) {
    test(`${name}: a queued ticket of another repository on ${tracker} builds here, merges and closes there`, { skip: missing(...new Set([name, tracker])) }, async () => {
      const outside = await projectOn(tracker);
      try {
        await loop(name, ({ project: { repo }, on }) => {
          const { issues } = hosted({ repository: tracker, issues: tracker }), from = outside.repo;
          const n = numberOf(issues.create(from, 'Outside', ['cl:risk:low'], 'Goal: add one file.'));
          return {
            providers: { issueMap: { [from]: { issues: tracker, repo } } },
            config: { trustedAuthors: [issues.login()] },
            queue: [`${from}#${n}`],
            // The claim label goes last.
            closed: () => { const { state, labels } = issues.view(from, n); return state === 'CLOSED' && !labels.some((l) => l.name === 'cl:session'); },
            check: () => {
              const merged = on.pullRequests(repo, { state: 'merged' });
              assert.equal(merged.length, 1);
              const url = on.webUrl(repo, { kind: 'pullRequest', number: merged[0]!.number }), said = issues.comments(from, n, false).map((c) => c.body);
              assert.ok(said.some((body) => body.includes(url)), `no comment names ${url}: ${JSON.stringify(said)}`);
              assert.equal(on.rawFile(repo, `ticket-${n}.txt`), 'one\n');
            },
          };
        });
      } finally { await outside.remove(); }
    });
  }
}
