// The watcher's whole loop on a running Gitea and Forgejo: the real watcher process with the plain session provider and a scripted agent
// in place of Claude Code, so no model runs. Three ready tickets go from pick to merged and closed: a plain one, one with cl:refine and
// one whose pull request gets a change request from a colleague. Runs with the live contract suite (.github/scripts/live-hosts.mjs), where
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
import { HOSTS } from '../../providers/test/live-hosts.mts';
import { testFolder } from '../../shared/test/temp.mts';

const POLL_MS = 3_000, LIMIT_MS = 5 * 60_000;
const LOOP = new URL('../src/poll/loop.mts', import.meta.url).href;
const SKILLS = fileURLToPath(new URL('../../../plugins/cedarloom-skills', import.meta.url));
const RISK = ['Alignment: low - as asked.', 'Impact: low - one file.', 'Verification: low - a test.', 'Door: two-way - a revert.', 'Error detection: low - the test.'];
const ASKED = 'Please add a second line.';
const numberOf = (url: string) => Number(/\/(\d+)$/.exec(url)?.[1]);

// The agent: does what the brief of its step asks for and logs which one it got. A build writes a file named after its issue, a
// follow-up adds a line to it only where the brief quotes the change request, and pushes as its brief says.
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
  writeFileSync('.cedarloom/pull-request.json', JSON.stringify({ title: 'feat: write ticket ' + issue, fields: { summary: 'Adds the file.', closes: [/Closes (\\S+#\\d+)/.exec(brief)[1]], done: [{ status: 'met', item: 'The file is there', evidence: 'its commit' }], risk: 'Low: one file, a revert undoes it.', merge: ${JSON.stringify(RISK)} } }));
}
else if (step === 'follow-up' && brief.includes('> ${ASKED}')) {
  const branch = /, branch .([^\\x60]+)/.exec(brief)[1];
  commit('ticket-' + /\\/(\\d+)-/.exec(branch)[1] + '.txt', 'two\\n');
  git('push', 'origin', 'HEAD:refs/heads/' + branch);
} else result = { summary: null, reason: 'unexpected brief: ' + brief.split('\\n')[0] };
writeFileSync('.cedarloom/result.json', JSON.stringify(result));
console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'done' }));
`;

for (const name of ['gitea', 'forgejo']) {
  const vars = `CEDARLOOM_LIVE_${name.toUpperCase()}`;
  const url = process.env[`${vars}_HOST`]?.replace(/\/+$/, '') ?? '', token = process.env[`${vars}_TOKEN`] ?? '';
  test(`${name}: the watcher takes a plain ticket, one to refine and one with a colleague's change request from pick to merged and closed`, { skip: url && token ? false : `no instance given: set ${vars}_HOST and ${vars}_TOKEN (docs/providers/index.md)` }, async () => {
    const root = testFolder(`live-loop-${name}-`), bin = join(root, 'bin'), config = join(root, 'config', 'cedarloom'), clone = join(root, 'clone'), agentLog = join(root, 'agent.log');
    for (const dir of [bin, config, join(root, 'state', 'cedarloom', 'watcher')]) mkdirSync(dir, { recursive: true });
    writeFileSync(join(bin, 'claude'), agent(agentLog), { mode: 0o755 });
    writeFileSync(agentLog, '');
    const { env } = ISSUE_PROVIDERS[name]!;
    Object.assign(process.env, { [env.host]: url, [env.token(url)]: token, GIT_CONFIG_GLOBAL: join(root, '.gitconfig') });
    const project = await HOSTS[name]!({ url, token }), { repo, other } = project, forge = project.forge!;
    const { repository: on, issues } = hosted({ repository: name, issues: name });
    let output = '';
    let watcher: ReturnType<typeof spawn> | undefined;
    try {
      writeFileSync(join(root, '.gitconfig'), `[user]\n\tname = t\n\temail = t@example.invalid\n[http "${url}/"]\n\textraHeader = Authorization: Basic ${Buffer.from(`${on.login()}:${token}`).toString('base64')}\n`);
      execFileSync(gitProgram()!, ['clone', '-q', on.cloneUrl(repo), clone], { stdio: 'pipe' });
      writeFileSync(join(config, 'cedarloom.json'), JSON.stringify({ merge: true, session: 'plain', sandbox: 'none', agents: ['claude'], providers: { repository: name, issues: name }, watch: { repos: { [repo]: { workMode: 'build', path: clone, autonomy: { level: 'full' } } } } }));
      // Without a required check the watcher may merge a new head before the colleague's review is there.
      const rule = await fetch(`${url}/api/v1/repos/${repo}/branch_protections`, { method: 'POST', headers: { Authorization: `token ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ rule_name: 'main', branch_name: 'main', enable_status_check: true, status_check_contexts: ['build'] }) });
      assert.equal(rule.status, 201);
      const ticket = (title: string, labels: string[]) => numberOf(issues.create(repo, title, ['cl:ready-for-agent', ...labels], 'Goal: add one file.'));
      const plain = ticket('Plain', ['cl:risk:low']), refined = ticket('Thin', ['cl:refine']), changed = ticket('Changed', ['cl:risk:low']);
      // A home that does not exist: the host check cannot read the machine and allows 2 workers, whatever its load.
      watcher = spawn(process.execPath, ['--input-type=module', '--eval', `await (await import(${JSON.stringify(LOOP)})).run('info', ${POLL_MS})`], {
        env: { ...process.env, PATH: `${bin}${delimiter}${process.env['PATH']}`, HOME: join(root, 'no-home'), XDG_CONFIG_HOME: join(root, 'config'), XDG_STATE_HOME: join(root, 'state'), XDG_DATA_HOME: join(root, 'data'), CEDARLOOM_SKILLS_DIR: SKILLS },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      for (const stream of [watcher.stdout!, watcher.stderr!]) stream.on('data', (chunk: Buffer) => { output += chunk.toString(); });
      const tickets = [plain, refined, changed], judged = new Set<string>();
      let asked = false;
      for (const end = Date.now() + LIMIT_MS; !tickets.every((n) => issues.view(repo, n).state === 'CLOSED');) {
        assert.ok(Date.now() < end, 'the tickets did not end in time');
        assert.equal(watcher.exitCode ?? watcher.signalCode, null, 'the watcher ended');
        assert.ok(!/flow run \S+ ended failed/.test(output), 'a flow run failed');
        // The host's CI: each new head gets its check, which the merge waits for, so the colleague's review comes first. They ask for
        // changes on the first head and approve the one the follow-up leaves.
        for (const { number, headRefOid: head } of on.pullRequests(repo, { state: 'open' })) {
          if (judged.has(head)) continue;
          judged.add(head);
          const reviewed = on.closingIssues(repo, number).some((i) => i.number === changed);
          if (reviewed && !asked) {
            asked = true;
            const review = await fetch(`${url}/api/v1/repos/${repo}/pulls/${number}/reviews`, { method: 'POST', headers: { Authorization: `token ${token}`, Sudo: other, 'Content-Type': 'application/json' }, body: JSON.stringify({ commit_id: head, event: 'REQUEST_CHANGES', body: ASKED }) });
            assert.equal(review.status, 200);
          } else if (reviewed && readFileSync(agentLog, 'utf8').includes('follow-up')) await forge.review(number, head, 'approved', 'Thanks');
          await forge.check(head, 'build', 'success');
        }
        await sleep(500);
      }
      for (const n of tickets) assert.deepEqual(issues.closing(repo, n)?.closedBy.map((p) => p.state), ['MERGED'], `#${n}`);
      assert.equal(issues.view(repo, refined).title, 'Refined ticket');
      assert.equal(on.rawFile(repo, `ticket-${plain}.txt`), 'one\n');
      assert.equal(on.rawFile(repo, `ticket-${changed}.txt`), 'one\ntwo\n');
    } catch (e) {
      throw new Error(`${(e as Error).message}\nagent:\n${readFileSync(agentLog, 'utf8')}\nwatcher:\n${output}`, { cause: e });
    } finally {
      if (watcher?.exitCode === null && watcher.signalCode === null) { watcher.kill(); await once(watcher, 'exit'); }
      await project.remove();
    }
  });
}
