import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { accountsMap, LABELS, modelLine, Refused, resolveConfig } from '@cedarloom/config/config';
import { pickAccount } from '../src/accounts/registry.mts';
import { readAccounts } from '@cedarloom/config/provider-reads';
import { checkAccounts, readAccount } from '../src/accounts/run.mts';
import { readings } from '@cedarloom/watcher/capacity';
import { codexHome } from '../../shared/test/codex-home.mts';
import { AGY_LISTS, pluginList, unmet } from '../../shared/test/fake-claude.mts';
import { installSessionProvider, linkGit } from '../../shared/test/ext-provider.mts';
import { clonedRepo, initRepo } from '../../shared/test/git-repo.mts';
import { buildFirst, cycles, sshOrigin } from '../../watcher/test/flow-start.mts';
import { SPEC } from '../../shared/test/spec.mts';
import { UNEDITED } from '../../watcher/test/unedited.mts';

const RUN = fileURLToPath(new URL('../src/accounts/run.mts', import.meta.url));
const PLAIN = fileURLToPath(new URL('../src/session/plain.mts', import.meta.url));
const TERMINAL = fileURLToPath(new URL('../src/session/terminal.mts', import.meta.url));
const PLUGIN_ROOT = fileURLToPath(new URL('../../../plugins/cedarloom/', import.meta.url));

function makeBin(root: string) {
  const bin = join(root, 'bin');
  mkdirSync(bin, { recursive: true });
  const answer = join(root, 'claude-answer.json');
  writeFileSync(answer, `${JSON.stringify({
    type: 'control_response',
    response: {
      subtype: 'success',
      request_id: 'usage',
      response: {
        rate_limits_available: true,
        rate_limits: {
          five_hour: { utilization: 25, resets_at: '2026-12-16T13:00:00Z' },
          seven_day: { utilization: 40, resets_at: '2026-12-21T13:00:00Z' },
        },
      },
    },
  })}\n`);
  writeFileSync(
    join(bin, 'claude'),
    `#!/bin/sh\nread line\ncase "$line" in *'"subtype":"get_usage"'*) /bin/cat '${answer}' ;; esac\nexec /bin/sleep 30\n`,
    { mode: 0o755 },
  );
  const nowSec = Math.floor(Date.now() / 1000);
  const codexAuth = {
    schema_version: 1,
    accounts: [{
      account_key: 'k',
      active: true,
      usage: {
        source: 'cache',
        updated_at: nowSec,
        primary: { used_percent: 50, window_minutes: 300, resets_at: nowSec + 3600 },
        secondary: { used_percent: 50, window_minutes: 10080, resets_at: nowSec + 86400 },
      },
    }],
  };
  writeFileSync(join(bin, 'codex-auth'), `#!/bin/sh\necho '${JSON.stringify(codexAuth)}'\n`, { mode: 0o755 });
  chmodSync(join(bin, 'claude'), 0o755);
  chmodSync(join(bin, 'codex-auth'), 0o755);
  linkGit(bin);
  return bin;
}

function userCfg(root: string, doc: object) {
  const cfgHome = join(root, 'config');
  mkdirSync(join(cfgHome, 'cedarloom'), { recursive: true });
  writeFileSync(join(cfgHome, 'cedarloom', 'cedarloom.json'), JSON.stringify(doc));
  return cfgHome;
}

// A Claude account of the pool as its provider gives it: used, the percent of its 5-hour and weekly windows.
const poolAccount = (id: string, [five, seven]: [five: number, seven: number], active = false) => ({ agent: 'claude' as const, id, active, disabled: false, status: 'ok', age: 10, five: { pct: five, resetsAt: null }, seven: { pct: seven, resetsAt: null }, models: {}, lines: { fiveHour: 90, weekly: 95 } });
// The accounts provider pool/acc, an approved extension's: it reads accounts, picks the one with the fewest workers and the most weekly
// room, and wraps a command as "<program> run <account> -- <args>", with --later before the -- for an interactive one; it refuses account 0.
const installPool = (env: NodeJS.ProcessEnv, accounts: object[], program = '/usr/bin/false') => installSessionProvider(`const [sub, input] = process.argv.slice(2);
const asked = JSON.parse(input);
const answers = {
  read: () => ({ agent: asked.agent, state: 'read', accounts: ${JSON.stringify(accounts)} }),
  check: () => ({ state: 'read', accounts: ${JSON.stringify(accounts)}.map(({ id, status }) => ({ id, status })) }),
  pick: () => {
    const busy = (a) => asked.options.running?.[a.id] ?? 0;
    const [best] = asked.usage.accounts.sort((x, y) => busy(x) - busy(y) || x.seven.pct - y.seven.pct);
    return { account: best ? { id: best.id, active: best.active } : null };
  },
  wrap: () => {
    if (asked.account === '0') throw new Error('no account 0');
    return { file: ${JSON.stringify(program)}, args: ['run', asked.account, ...(asked.interactive ? ['--later'] : []), '--', ...asked.args] };
  },
};
console.log(JSON.stringify(answers[sub]()));
`, { id: 'pool', provider: 'acc', capability: 'accounts', env });

test('accounts config picks the provider', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-accounts-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = makeBin(root);

  // 1. An agent without a choice reads its signed-in account, and an extension's provider is the user config's choice.
  const cfgDefault = userCfg(join(root, 'default'), {});
  const byDefault = resolveConfig({ project: null, skipProject: true, env: { XDG_CONFIG_HOME: cfgDefault, PATH: bin } });
  assert.deepEqual(byDefault.accounts.claude, { provider: 'signed-in', layer: 'default' });
  assert.deepEqual(byDefault.accounts.codex, { provider: 'signed-in', layer: 'default' });
  const cfgPool = userCfg(join(root, 'pool'), { accounts: { claude: 'pool/acc' } });
  const withPool = resolveConfig({ project: null, skipProject: true, env: { XDG_CONFIG_HOME: cfgPool, PATH: bin } });
  assert.deepEqual(withPool.accounts.claude, { provider: 'pool/acc', layer: 'user' });

  // 2. Each reads through its provider.
  const cfgSignedIn = userCfg(join(root, 'signed-in'), { accounts: { claude: 'signed-in' } });
  const resolvedSignedIn = resolveConfig({ project: null, skipProject: true, env: { XDG_CONFIG_HOME: cfgSignedIn, PATH: bin } });
  assert.deepEqual(resolvedSignedIn.accounts.claude, { provider: 'signed-in', layer: 'user' });

  const { PATH: oldPath, XDG_STATE_HOME: oldState } = process.env;
  try {
    process.env['PATH'] = bin;
    process.env['XDG_STATE_HOME'] = join(root, 'state');
    installPool(process.env, [poolAccount('1', [95, 95], true), { ...poolAccount('2', [0, 0]), status: 'relogin_required' }]);
    const bySignedIn = await readAccount('claude', accountsMap(resolvedSignedIn.accounts));
    assert.equal(bySignedIn.reader, 'claude get_usage');
    assert.equal(bySignedIn.state, 'read');
    assert.equal(bySignedIn.accounts[0]?.id, 'signed-in');
    assert.equal(bySignedIn.accounts[0]?.five?.pct, 25);

    const byPool = await readAccount('claude', accountsMap(withPool.accounts));
    assert.equal(byPool.reader, 'pool/acc');
    assert.equal(byPool.state, 'read');
    assert.equal(byPool.accounts[0]?.id, '1');

    // Capacity readings(accounts) propagates accounts.claude: "signed-in" through subprocess run.mts.
    const capRead = readings(accountsMap(resolvedSignedIn.accounts)).usage(['claude']);
    assert.equal(capRead[0]?.reader, 'claude get_usage');
    assert.equal(capRead[0]?.state, 'read');

    // modelLine / pickReviewer honors accounts.claude: "signed-in" (Claude 60% room > Codex 50% room -> Claude) vs pool/acc (5% room < Codex 50% room -> Codex).
    const cfgReviewSignedIn = userCfg(join(root, 'review-signed-in'), { agents: ['claude', 'codex'], models: { review: ['frontier'] }, accounts: { claude: 'signed-in' } });
    const cfgReviewPool = userCfg(join(root, 'review-pool'), { agents: ['claude', 'codex'], models: { review: ['frontier'] }, accounts: { claude: 'pool/acc' } });
    const resReviewSignedIn = resolveConfig({ project: null, skipProject: true, env: { XDG_CONFIG_HOME: cfgReviewSignedIn, PATH: bin } });
    const resReviewPool = resolveConfig({ project: null, skipProject: true, env: { XDG_CONFIG_HOME: cfgReviewPool, PATH: bin } });
    assert.match(modelLine(resReviewSignedIn, 'claude'), /reviewers claude /);
    assert.match(modelLine(resReviewPool, 'claude'), /reviewers codex /);

    const syncPool = readAccounts(['claude'], accountsMap(withPool.accounts));
    assert.equal(syncPool[0]?.reader, 'pool/acc');
    assert.equal(syncPool[0]?.state, 'read');

    assert.deepEqual(await checkAccounts('claude', { claude: 'pool/acc' }), {
      provider: 'pool/acc',
      state: 'read',
      accounts: [{ id: '1', status: 'ok' }, { id: '2', status: 'relogin_required' }],
    });

    // signed-in has no login check and returns skipped.
    const skippedCheck = await checkAccounts('claude', { claude: 'signed-in' });
    assert.equal(skippedCheck.state, 'skipped');
  } finally {
    process.env['PATH'] = oldPath;
    if (oldState === undefined) delete process.env['XDG_STATE_HOME']; else process.env['XDG_STATE_HOME'] = oldState;
  }

  // 3. Invalid accounts provider, project config, and local config are refused.
  const cfgBad = userCfg(join(root, 'bad-provider'), { accounts: { codex: 'unknown' } });
  assert.throws(() => resolveConfig({ project: null, skipProject: true, env: { XDG_CONFIG_HOME: cfgBad, PATH: bin } }), Refused);
  // An extension's accounts provider is taken for any agent; a value of another form is not.
  const cfgExt = userCfg(join(root, 'ext-provider'), { accounts: { codex: 'pool/acc' } });
  assert.equal(resolveConfig({ project: null, skipProject: true, env: { XDG_CONFIG_HOME: cfgExt, PATH: bin } }).accounts.codex.provider, 'pool/acc');
  const cfgExtBad = userCfg(join(root, 'ext-bad'), { accounts: { codex: 'Pool/acc/x' } });
  assert.throws(() => resolveConfig({ project: null, skipProject: true, env: { XDG_CONFIG_HOME: cfgExtBad, PATH: bin } }), Refused);
  const cfgLocal = userCfg(join(root, 'local-bad'), { repos: { 'acme/app': { accounts: { claude: 'signed-in' } } } });
  assert.throws(() => resolveConfig({ project: null, repo: 'acme/app', skipProject: true, env: { XDG_CONFIG_HOME: cfgLocal, PATH: bin } }), Refused);
  const proj = join(root, 'proj');
  mkdirSync(proj, { recursive: true });
  writeFileSync(join(proj, 'cedarloom.json'), JSON.stringify({ accounts: { claude: 'signed-in' } }));
  assert.throws(() => resolveConfig({ project: proj, env: { XDG_CONFIG_HOME: cfgDefault, PATH: bin } }), Refused);

  // 4. packages/providers/src/accounts/run.mts rejects invalid CLI arguments with exit 2.
  for (const args of [
    [],
    ['unknown', 'claude'],
    ['read'],
    ['read', 'gemini'],
    ['read', '--provider', 'codex=unknown', 'codex'],
    ['read', '--provider', 'claude=pool/acc', '--provider', 'claude=signed-in', 'claude'],
    ['read', '--provider', 'badformat', 'claude'],
    ['check', 'claude', 'codex'],
  ]) {
    const res = spawnSync(process.execPath, [RUN, ...args], { encoding: 'utf8' });
    assert.equal(res.status, 2, `${args.join(' ')}: ${res.stderr}`);
  }
});

test('worker runs on its own account', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-worker-account-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  // 1. The signed-in account is never picked: its worker runs without --account.
  assert.equal(pickAccount('claude', { agent: 'claude', reader: 'signed-in', state: 'read', accounts: [poolAccount('1', [10, 10], true)] }, { claude: 'signed-in' }), null);

  // 2. plain.mts + terminal.mts with a fake pool program and claude: --settings, --plugin-dir, resume/nudge, continue, sessionOf, stderr redaction, and refusals.
  const bin = join(root, 'bin');
  mkdirSync(bin, { recursive: true });
  const poolLog = join(root, 'pool-calls.log');
  const claudeLog = join(root, 'claude-calls.log');
  // The program the pool's wrap runs: run <account> -- <args>. Account 1 fails and names an address.
  const fakePool = `#!/bin/sh
slot="$2"
if [ "$1" != "run" ] || [ "$3" != "--" ]; then exit 2; fi
if [ "$slot" = "1" ]; then
  echo "Error: account 1 (secret-active@example.com) cannot run" >&2
  exit 1
fi
shift 3
printf '%s\\t%s\\t%s\\n' "$slot" "\${CLAUDE_CONFIG_DIR:-UNSET}" "$*" >> ${JSON.stringify(poolLog)}
exec ${JSON.stringify(join(bin, 'claude'))} "$@"
`;
  const fakeClaude = `#!/bin/sh
if [ "$1" = "--version" ]; then echo '2.1.346 (Claude Code)'; exit 0; fi
${pluginList('\'[{"id":"cedarloom@cedarloom"},{"id":"extra@market"},{"id":"cc-plugin@builtin"}]\'')}
printf '%s\\n' "$*" >> ${JSON.stringify(claudeLog)}
case "$*" in
  *"--resume"*)
    mkdir -p .cedarloom
    printf '{"pr":null,"summary":"resumed","followUps":[]}\\n' > .cedarloom/result.json
    printf '{"type":"result","session_id":"11111111-1111-4111-8111-111111111111","is_error":false}\\n'
    ;;
  *)
    if [ "$(cat .cedarloom/brief.md)" = "nudge-me" ]; then
      printf '{"type":"result","session_id":"11111111-1111-4111-8111-111111111111","is_error":false}\\n'
    else
      mkdir -p .cedarloom
      printf '{"pr":null,"summary":"done","followUps":[]}\\n' > .cedarloom/result.json
      printf '{"type":"result","session_id":"22222222-2222-4222-8222-222222222222","is_error":false}\\n'
    fi
    ;;
esac
`;
  const pool = join(bin, 'pool');
  writeFileSync(pool, fakePool, { mode: 0o755 });
  writeFileSync(join(bin, 'claude'), fakeClaude, { mode: 0o755 });
  chmodSync(join(bin, 'claude'), 0o755);

  const clone = clonedRepo(root);
  const stateHome = join(root, 'state-plain');
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env['PATH']}`, XDG_STATE_HOME: stateHome, CLAUDE_CONFIG_DIR: join(root, 'preset-claude'), CODEX_HOME: codexHome(), CEDARLOOM_LINGER_MS: '50' };
  installPool(env, [], pool);
  const brief = join(root, 'brief.md');
  writeFileSync(brief, 'nudge-me\n');

  // plain.mts start with --account 2: runs plugin list, the check that CedarLoom loads, initial turn AND nudge resume through the pool's wrap with --settings and --plugin-dir, strips CLAUDE_CONFIG_DIR, disables profile cedarloom@cedarloom, and formats status.session.open.
  const started = JSON.parse(execFileSync(process.execPath, [PLAIN, 'start', '--repo', clone, '--branch', 'feat/acc-2', '--base', 'main', '--brief-file', brief, '--agent', 'claude', '--permission-mode', 'auto', '--model', 'opus', '--account', '2', '--accounts-provider', 'pool/acc', '--sandbox', 'none'], { env, encoding: 'utf8' }));
  let st = null;
  for (let i = 0; i < 60; i++) {
    st = JSON.parse(execFileSync(process.execPath, [PLAIN, 'status', started.job], { env, encoding: 'utf8' }));
    if (st.status !== 'running') break;
    await sleep(100);
  }
  assert.equal(st.status, 'done');
  assert.equal(st.result.summary, 'resumed');
  assert.equal(st.session.open, `cd '${started.worktree}' && '${pool}' 'run' '2' '--later' '--' '--resume' '11111111-1111-4111-8111-111111111111'`);
  // A job whose record holds no command for its account shows no link.
  const record = join(stateHome, 'cedarloom', 'session', 'plain', started.job, 'job.json');
  const whole = readFileSync(record, 'utf8');
  const { resume, ...older } = JSON.parse(whole);
  assert.ok(resume);
  writeFileSync(record, JSON.stringify(older));
  assert.equal(JSON.parse(execFileSync(process.execPath, [PLAIN, 'status', started.job], { env, encoding: 'utf8' })).session, null);
  writeFileSync(record, whole);

  const settings = JSON.parse(readFileSync(join(stateHome, 'cedarloom', 'session', 'plain', started.job, 'settings.json'), 'utf8'));
  assert.deepEqual(settings.enabledPlugins, { 'cedarloom@cedarloom': false, 'extra@market': false });

  const calls = readFileSync(poolLog, 'utf8').trim().split('\n').map((l) => l.split('\t'));
  assert.equal(calls.length, 4, `expected plugin list + check + initial + resume, got: ${JSON.stringify(calls)}`);
  assert.equal(calls[0]?.[0], '2');
  assert.equal(calls[0]?.[1], 'UNSET');
  assert.match(calls[0]?.[2] ?? '', /^plugin list --json$/);
  // The check gets the worker's own options.
  assert.match(calls[1]?.[2] ?? '', / plugin list --json$/);
  for (const runCall of calls.slice(1)) {
    assert.equal(runCall[0], '2');
    assert.equal(runCall[1], 'UNSET');
    assert.ok(runCall[2]?.includes('--settings '), runCall[2]);
    assert.ok(runCall[2]?.includes(`--plugin-dir ${PLUGIN_ROOT}`), runCall[2]);
  }
  assert.ok(calls[3]?.[2]?.includes('--resume 11111111-1111-4111-8111-111111111111'));

  // Ensure the lingering runner process exited before continue (status reports done as soon as GRACE is written).
  execFileSync(process.execPath, [PLAIN, 'stop', started.job], { env, encoding: 'utf8' });

  // plain.mts continue with --account 4 runs on account 4.
  const brief2 = join(root, 'brief2.md');
  writeFileSync(brief2, 'continued-work\n');
  const cont = JSON.parse(execFileSync(process.execPath, [PLAIN, 'continue', started.job, '--agent', 'claude', '--permission-mode', 'auto', '--model', 'opus', '--account', '4', '--accounts-provider', 'pool/acc', '--sandbox', 'none', '--brief-file', brief2], { env, encoding: 'utf8' }));
  for (let i = 0; i < 60; i++) {
    st = JSON.parse(execFileSync(process.execPath, [PLAIN, 'status', cont.job], { env, encoding: 'utf8' }));
    if (st.status !== 'running') break;
    await sleep(100);
  }
  assert.equal(st.status, 'done');
  assert.equal(st.session.open, `cd '${cont.worktree}' && '${pool}' 'run' '4' '--later' '--' '--resume' '22222222-2222-4222-8222-222222222222'`);
  const afterCont = readFileSync(poolLog, 'utf8').trim().split('\n').slice(4).map((l) => l.split('\t'));
  assert.ok(afterCont.some((c) => c[0] === '4' && c[2]?.includes(`--plugin-dir ${PLUGIN_ROOT}`)));
  execFileSync(process.execPath, [PLAIN, 'stop', cont.job], { env, encoding: 'utf8' });

  // The plugin folders of an account's worker must load too.
  const unloaded = spawnSync(process.execPath, [PLAIN, 'start', '--repo', clone, '--branch', 'feat/acc-3', '--base', 'main', '--brief-file', brief2, '--agent', 'claude', '--permission-mode', 'auto', '--account', '2', '--accounts-provider', 'pool/acc', '--sandbox', 'none'], { env: { ...env, FAKE_CHECKED: unmet('cedarloom@inline') }, encoding: 'utf8' });
  assert.equal(unloaded.status, 3);
  assert.match(unloaded.stderr, /refused start: Claude Code would run the worker without CedarLoom: Dependency "cedarloom-skills@cedarloom" is disabled/);

  // An account whose program fails refuses the start without the program's stderr, which may hold an address.
  const activeFail = spawnSync(process.execPath, [PLAIN, 'start', '--repo', clone, '--branch', 'feat/acc-1', '--base', 'main', '--brief-file', brief2, '--agent', 'claude', '--permission-mode', 'auto', '--account', '1', '--accounts-provider', 'pool/acc', '--sandbox', 'none'], { env, encoding: 'utf8' });
  assert.equal(activeFail.status, 2);
  assert.match(activeFail.stderr, /plugin list on account 1 of pool\/acc failed with exit status 1/);
  assert.ok(!activeFail.stderr.includes('secret-active@example.com'), activeFail.stderr);

  // --account validation refusals (invalid id, leading-dash flag injection, non-claude, sandbox srt before credentials).
  writeFileSync(join(bin, 'agy'), `#!/bin/sh\n${AGY_LISTS}\n`, { mode: 0o755 });
  const refusals: [extra: string[], pattern: RegExp][] = [
    [['--agent', 'claude', '--account=-2', '--accounts-provider', 'pool/acc', '--sandbox', 'none'], /usage: --account must be an account id/],
    [['--agent', 'claude', '--account=--help', '--accounts-provider', 'pool/acc', '--sandbox', 'none'], /usage: --account must be an account id/],
    [['--agent', 'claude', '--account', '2', '--sandbox', 'none'], /usage: --account and --accounts-provider go together/],
    [['--agent', 'claude', '--account', '2', '--accounts-provider', 'signed-in', '--sandbox', 'none'], /usage: accounts provider signed-in wraps no command/],
    [['--agent', 'codex', '--account', '2', '--accounts-provider', 'pool/acc', '--sandbox', 'none'], /usage: --account is for claude only/],
    [['--agent', 'antigravity', '--account', '2', '--accounts-provider', 'pool/acc', '--sandbox', 'none'], /usage: --account is for claude only/],
    [['--agent', 'claude', '--account', '2', '--accounts-provider', 'pool/acc', '--sandbox', 'srt'], /usage: --account requires --sandbox none, not srt/],
  ];
  for (const [extra, pattern] of refusals) {
    const r = spawnSync(process.execPath, [PLAIN, 'start', '--repo', clone, '--branch', 'feat/bad', '--base', 'main', '--brief-file', brief2, '--permission-mode', 'auto', ...extra], { env, encoding: 'utf8' });
    assert.equal(r.status, 2, `${extra.join(' ')}: ${r.stderr}`);
    assert.match(r.stderr, pattern, extra.join(' '));
  }
  // An account the provider does not take refuses the start at its wrap.
  const badSlot = spawnSync(process.execPath, [PLAIN, 'start', '--repo', clone, '--branch', 'feat/bad', '--base', 'main', '--brief-file', brief2, '--permission-mode', 'auto', '--agent', 'claude', '--account', '0', '--accounts-provider', 'pool/acc', '--sandbox', 'none'], { env, encoding: 'utf8' });
  assert.equal(badSlot.status, 3, badSlot.stderr);
  assert.match(badSlot.stderr, /refused start: accounts provider pool\/acc wrap failed/);
  // An extension's wrap that breaks core's schema refuses the start and names the provider.
  installSessionProvider('console.log(JSON.stringify({ file: "relative", args: [] }));\n', { id: 'rogue', provider: 'acc', capability: 'accounts', env });
  const badWrap = spawnSync(process.execPath, [PLAIN, 'start', '--repo', clone, '--branch', 'feat/bad', '--base', 'main', '--brief-file', brief2, '--permission-mode', 'auto', '--agent', 'claude', '--account', 'a1', '--accounts-provider', 'rogue/acc', '--sandbox', 'none'], { env, encoding: 'utf8' });
  assert.equal(badWrap.status, 3, badWrap.stderr);
  assert.match(badWrap.stderr, /refused start: accounts provider rogue\/acc wrap failed: .*output failed schema/);
  const contSrt = spawnSync(process.execPath, [PLAIN, 'continue', cont.job, '--agent', 'claude', '--permission-mode', 'auto', '--account', '2', '--accounts-provider', 'pool/acc', '--sandbox', 'srt'], { env, encoding: 'utf8' });
  assert.equal(contSrt.status, 2, contSrt.stderr);
  assert.match(contSrt.stderr, /usage: --account requires --sandbox none, not srt/);

  // terminal.mts with --account 2 unsets CLAUDE_CONFIG_DIR and execs the pool's wrap with --plugin-dir.
  const termLauncher = join(root, 'term-launcher.sh');
  const termScriptOut = join(root, 'term-script.path');
  writeFileSync(termLauncher, `#!/bin/sh\necho "$1" > ${JSON.stringify(termScriptOut)}\n/bin/sh "$1" &\n`, { mode: 0o755 });
  chmodSync(termLauncher, 0o755);
  const termStarted = JSON.parse(execFileSync(process.execPath, [TERMINAL, 'start', '--repo', clone, '--branch', 'feat/term-2', '--base', 'main', '--brief-file', brief2, '--agent', 'claude', '--permission-mode', 'auto', '--model', 'opus', '--account', '2', '--accounts-provider', 'pool/acc', '--terminal-command', JSON.stringify([termLauncher])], { env, encoding: 'utf8' }));
  const runSh = readFileSync(readFileSync(termScriptOut, 'utf8').trim(), 'utf8');
  assert.ok(runSh.includes('unset CLAUDE_CONFIG_DIR'), runSh);
  assert.ok(runSh.includes(`exec '${pool}' 'run' '2' '--'`), runSh);
  assert.ok(runSh.includes(`'--plugin-dir' '${PLUGIN_ROOT}'`), runSh);
  assert.ok(termStarted.job);

  // 3. End-to-end watcher poll: runs the picked account, spreads the second start to the next, runs the active account without --account, and clears stale account on continueLimited.
  const runWatcherPoll = ({ accounts, issues, initialJobs, extraCfg = {} }: { accounts: object[]; issues: number[]; initialJobs?: (provider: string) => object[]; extraCfg?: object }) => {
    const wRoot = mkdtempSync(join(root, 'watcher-'));
    const wState = join(wRoot, 'state');
    const wCfg = join(wRoot, 'cfg');
    const wBin = join(wRoot, 'bin');
    const wRepo = join(wRoot, 'r');
    mkdirSync(join(wState, 'cedarloom', 'watcher'), { recursive: true });
    mkdirSync(join(wCfg, 'cedarloom'), { recursive: true });
    mkdirSync(join(wRoot, 'home'), { recursive: true });
    mkdirSync(wBin, { recursive: true });
    mkdirSync(wRepo, { recursive: true });
    initRepo(wRepo);
    const ssh = sshOrigin(wRoot, wRepo, 'o/r');
    buildFirst(wCfg);
    installPool({ ...process.env, XDG_STATE_HOME: wState }, accounts, pool);
    writeFileSync(join(wBin, 'claude'), fakeClaude, { mode: 0o755 });
    const head = `{"target":{"oid":"${'d'.repeat(40)}","statusCheckRollup":{"state":"SUCCESS"},"history":{"nodes":[]}}}`;
    const listed = issues.map((n, i) => ({ number: n, title: `Issue ${n}`, labels: [{ name: LABELS.ready }], createdAt: `2026-12-0${i + 1}T00:00:00Z`, updatedAt: '2026-12-09T00:00:00Z', body: SPEC }));
    const full = (n: number, i: number) => ({ number: n, title: `Issue ${n}`, state: 'OPEN', labels: [{ name: LABELS.ready }, { name: 'cl:risk:high' }], repo: 'o/r', pullRequest: false, author: 'me', association: 'OWNER', body: SPEC, at: `2026-12-0${i + 1}T00:00:00Z`, url: `https://github.com/o/r/issues/${n}` });
    writeFileSync(join(wBin, 'gh'), `#!/bin/sh
cat > /dev/null
case "$*" in
  "api user --jq .login") echo me ;;
  *"r0: repository"*) echo '{"data":{"r0":{"defaultBranchRef":${head}}}}' ;;
  *defaultBranchRef*) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main",${head.slice(1, -1)}},"f0":null,"f1":null,"f2":null,"f3":null}}}' ;;
  *userContentEdits*) echo '${UNEDITED}' ;;
  *closedByPullRequestsReferences*) echo '{"data":{"repository":{"issue":{"state":"OPEN","labels":{"nodes":[]},"closedByPullRequestsReferences":{"nodes":[]}}}}}' ;;
  "issue list -R o/r"*) printf '%s\\n' '${JSON.stringify(listed).replaceAll("'", "'\\''")}' ;;
  *collaborators/me/permission*) echo '{"permission":"admin"}' ;;
  *timeline*) echo '{"event":"labeled","label":"${LABELS.ready}","actor":"me","at":"2026-12-01T00:00:00Z"}' ;;
  *--slurp*) echo '[[]]' ;;
  *matching-refs* | "label list"*) echo '[]' ;;
${issues.map((n, i) => `  "api repos/o/r/issues/${n} --jq"*) printf '%s\\n' '${JSON.stringify(full(n, i)).replaceAll("'", "'\\''")}' ;;`).join('\n')}
  "pr list"*) echo '${initialJobs ? '[{"number":7,"headRefName":"feat/7-x","isCrossRepository":false}]' : '[]'}' ;;
  *) ;;
esac
`, { mode: 0o755 });
    chmodSync(join(wBin, 'claude'), 0o755);
    chmodSync(join(wBin, 'gh'), 0o755);
    const provCalls = join(wRoot, 'provider-calls.jsonl');
    writeFileSync(provCalls, '');
    const prov = installSessionProvider(`import { appendFileSync } from 'node:fs';
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(provCalls)}, JSON.stringify(args) + '\\n');
if (args[0] === 'capabilities') { console.log(JSON.stringify({ permissionMode: true, plugins: true, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: true, link: true, account: true, worktree: true })); process.exit(0); }
if (args[0] === 'start') { console.log(JSON.stringify({ job: 'job-' + args[args.indexOf('--branch') + 1], worktree: '/w/' + args[args.indexOf('--branch') + 1], branch: args[args.indexOf('--branch') + 1] })); process.exit(0); }
if (args[0] === 'continue') { console.log(JSON.stringify({ job: 'cont-1', worktree: '/w/cont-1', branch: 'feat/7-x' })); process.exit(0); }
console.log(JSON.stringify({ job: args[1], status: 'running', result: null }));
`, { id: 'accounts-test', provider: 'fake', env: { ...process.env, XDG_STATE_HOME: wState } });
    writeFileSync(join(wState, 'cedarloom', 'watcher', 'host.json'), JSON.stringify({ maxWorkers: 4, memory: { reservePct: 0, compressorPct: 90, hardCompressorPct: 95, minFreeMiB: 0, hardMinFreeMiB: 0 }, cpu: { holdPct: 100, hardPct: 100 }, load: { holdPerCore: 20, hardPerCore: 20 } }));
    // Seed 5 small memory samples so Linux runners with low os.freemem() do not hold the second start under the 3 GiB default seed.
    const nowMs = Date.now();
    writeFileSync(join(wState, 'cedarloom', 'watcher', 'worker-memory.json'), JSON.stringify({
      swap: [],
      reserves: [],
      matched: [],
      samples: [1, 2, 3, 4, 5].map((pid) => ({ pid, bytes: 1024, at: nowMs - 60_000 })),
    }));
    const init = initialJobs?.(prov) ?? [];
    if (init.length) writeFileSync(join(wState, 'cedarloom', 'watcher', 'jobs.json'), JSON.stringify(init));
    writeFileSync(join(wCfg, 'cedarloom', 'cedarloom.json'), JSON.stringify({
      maxWorkers: 4,
      session: prov,
      accounts: { claude: 'pool/acc' },
      workerPermissionMode: 'bypassPermissions',
      flow: { select: [{ when: {}, template: 'build-first' }], triggers: { implement: { enabled: true } } },
      models: { build: [{ agent: 'claude', model: 'opus', effort: 'high' }] },
      watch: { repos: { 'o/r': { workMode: 'build', path: wRepo } } },
      ...extraCfg,
    }));
    // Ready issues start flow runs, whose build steps start a cycle later.
    const run = spawnSync(process.execPath, ['-e', cycles(issues.length ? 1 : 0)], {
      env: { ...process.env, ...ssh, HOME: join(wRoot, 'home'), XDG_CONFIG_HOME: wCfg, XDG_STATE_HOME: wState, XDG_DATA_HOME: join(wRoot, 'data'), PATH: `${wBin}${delimiter}${process.env['PATH']}` },
      encoding: 'utf8',
      timeout: 30_000,
    });
    assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
    const jobsPath = join(wState, 'cedarloom', 'watcher', 'jobs.json');
    const jobs = (() => { try { return JSON.parse(readFileSync(jobsPath, 'utf8')); } catch { return []; } })();
    return {
      jobs,
      log: run.stdout,
      calls: readFileSync(provCalls, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)),
    };
  };

  // Two ready issues: account 2 has the most weekly room, then account 4, as account 2 runs a worker by then.
  const spread = runWatcherPoll({ issues: [101, 102], accounts: [poolAccount('1', [10, 60], true), poolAccount('2', [20, 20]), poolAccount('4', [0, 40])] });
  const spreadStarts = spread.calls.filter((c) => c[0] === 'start');
  assert.equal(spreadStarts.length, 2, spread.log);
  assert.equal(spreadStarts[0][spreadStarts[0].indexOf('--account') + 1], '2');
  assert.equal(spreadStarts[1][spreadStarts[1].indexOf('--account') + 1], '4');
  assert.equal(spreadStarts[0][spreadStarts[0].indexOf('--accounts-provider') + 1], 'pool/acc');
  assert.deepEqual(spread.jobs.map((j: { account?: string }) => j.account), ['2', '4']);

  // The active account 1 is picked: the watcher omits --account so plain claude runs directly, while recording account '1'.
  const activeBest = runWatcherPoll({ issues: [201], accounts: [poolAccount('1', [10, 10], true), poolAccount('2', [10, 75])] });
  const [activeStart] = activeBest.calls.filter((c) => c[0] === 'start');
  assert.equal(activeStart.includes('--account'), false, activeStart.join(' '));
  assert.deepEqual(activeBest.jobs.map((j: { account?: string }) => j.account), ['1']);

  // continueLimited onto codex clears stale Claude account '2' and passes no --account.
  const contPoll = runWatcherPoll({
    issues: [],
    accounts: [poolAccount('1', [10, 40], true)],
    initialJobs: (prov) => [{
      job: 'old-limit',
      sessionProvider: prov,
      repo: 'o/r',
      pr: 7,
      followUp: true,
      branch: 'feat/7-x',
      started: new Date().toISOString(),
      agent: 'claude',
      model: 'opus',
      account: '2',
      limited: true,
      role: { build: { candidates: [{ agent: 'codex', model: 'gpt-6.2-sol' }] } },
    }],
    extraCfg: { watch: { repos: {} } },
  });
  const [contCall] = contPoll.calls.filter((c) => c[0] === 'continue');
  assert.ok(contCall, `expected continue call, got ${JSON.stringify(contPoll.calls)}`);
  assert.equal(contCall.includes('--account'), false, contCall.join(' '));
  assert.equal(contPoll.jobs.length, 1);
  assert.equal(contPoll.jobs[0].job, 'cont-1');
  assert.equal(contPoll.jobs[0].agent, 'codex');
  assert.equal(contPoll.jobs[0].account, undefined);
});
