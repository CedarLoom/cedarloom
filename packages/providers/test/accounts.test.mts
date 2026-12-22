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
import { parseCswap } from '../src/accounts/cswap.mts';
import { readAccounts } from '@cedarloom/config/provider-reads';
import { checkAccounts, readAccount } from '../src/accounts/run.mts';
import type { Account, AgentUsage, Lines } from '@cedarloom/hosts/agent/contract';
import { readings } from '@cedarloom/watcher/capacity';
import { codexHome } from '../../shared/test/codex-home.mts';
import { AGY_LISTS, pluginList, unmet } from '../../shared/test/fake-claude.mts';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';
import { clonedRepo, initRepo } from '../../shared/test/git-repo.mts';
import { buildFirst, cycles, sshOrigin } from '../../watcher/test/flow-start.mts';
import { SPEC } from '../../shared/test/spec.mts';

const RUN = fileURLToPath(new URL('../src/accounts/run.mts', import.meta.url));
const PLAIN = fileURLToPath(new URL('../src/session/plain.mts', import.meta.url));
const TERMINAL = fileURLToPath(new URL('../src/session/terminal.mts', import.meta.url));
const PLUGIN_ROOT = fileURLToPath(new URL('../../../plugins/cedarloom/', import.meta.url));

function makeBin(root: string) {
  const bin = join(root, 'bin');
  mkdirSync(bin, { recursive: true });
  const cswapList = {
    schemaVersion: 1,
    accounts: [
      {
        number: 1,
        active: true,
        usageStatus: 'ok',
        usageAgeSeconds: 10,
        email: 'secret@example.com',
        usage: {
          fiveHour: { pct: 95, resetsAt: '2026-12-16T12:00:00Z' },
          sevenDay: { pct: 95, resetsAt: '2026-12-20T12:00:00Z' },
        },
      },
      { number: 2, active: false, usageStatus: 'relogin_required', email: 'private@example.com' },
    ],
  };
  const cswapCfg = {
    schemaVersion: 1,
    settings: [
      { key: 'autoswitch.threshold', value: 90 },
      { key: 'autoswitch.weeklyThreshold', value: 95 },
    ],
  };
  writeFileSync(
    join(bin, 'cswap'),
    `#!/bin/sh\ncase "$1" in config) echo '${JSON.stringify(cswapCfg)}' ;; *) echo '${JSON.stringify(cswapList)}' ;; esac\n`,
    { mode: 0o755 },
  );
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
  chmodSync(join(bin, 'cswap'), 0o755);
  chmodSync(join(bin, 'claude'), 0o755);
  chmodSync(join(bin, 'codex-auth'), 0o755);
  return bin;
}

function userCfg(root: string, doc: object) {
  const cfgHome = join(root, 'config');
  mkdirSync(join(cfgHome, 'cedarloom'), { recursive: true });
  writeFileSync(join(cfgHome, 'cedarloom', 'cedarloom.json'), JSON.stringify(doc));
  return cfgHome;
}

// What a test sets of a Claude account's reading: its 5-hour (p5, r5) and weekly (p7, r7) use and reset.
type Reading = { active?: boolean; disabled?: boolean; status?: string; age?: number; p5?: number; r5?: number; p7?: number; r7?: number; models?: Account['models']; lines?: Lines | null };
const usage = (...accounts: Account[]): AgentUsage => ({ agent: 'claude', reader: 'cswap', state: 'read', accounts });

test('accounts config picks the provider', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cedarloom-accounts-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = makeBin(root);
  const emptyBin = join(root, 'empty-bin');
  mkdirSync(emptyBin);

  // 1. Default config resolves cswap when cswap is on PATH, signed-in when absent (and never leaks host PATH when PATH is omitted).
  const cfgDefault = userCfg(join(root, 'default'), {});
  const withCswap = resolveConfig({ project: null, skipProject: true, env: { XDG_CONFIG_HOME: cfgDefault, PATH: bin } });
  assert.deepEqual(withCswap.accounts.claude, { provider: 'cswap', layer: 'default' });
  assert.deepEqual(withCswap.accounts.codex, { provider: 'signed-in', layer: 'default' });
  const withoutCswap = resolveConfig({ project: null, skipProject: true, env: { XDG_CONFIG_HOME: cfgDefault, PATH: emptyBin } });
  assert.deepEqual(withoutCswap.accounts.claude, { provider: 'signed-in', layer: 'default' });
  const omittedPath = resolveConfig({ project: null, skipProject: true, env: { XDG_CONFIG_HOME: cfgDefault } });
  assert.deepEqual(omittedPath.accounts.claude, { provider: 'signed-in', layer: 'default' });

  // 2. Setting accounts.claude to signed-in reads the signed-in account even with cswap on PATH.
  const cfgSignedIn = userCfg(join(root, 'signed-in'), { accounts: { claude: 'signed-in' } });
  const resolvedSignedIn = resolveConfig({ project: null, skipProject: true, env: { XDG_CONFIG_HOME: cfgSignedIn, PATH: bin } });
  assert.deepEqual(resolvedSignedIn.accounts.claude, { provider: 'signed-in', layer: 'user' });

  const oldPath = process.env['PATH'];
  try {
    process.env['PATH'] = bin;
    const bySignedIn = await readAccount('claude', accountsMap(resolvedSignedIn.accounts));
    assert.equal(bySignedIn.reader, 'claude get_usage');
    assert.equal(bySignedIn.state, 'read');
    assert.equal(bySignedIn.accounts[0]?.id, 'signed-in');
    assert.equal(bySignedIn.accounts[0]?.five?.pct, 25);

    const byDefault = await readAccount('claude', accountsMap(withCswap.accounts));
    assert.equal(byDefault.reader, 'cswap');
    assert.equal(byDefault.state, 'read');
    assert.equal(byDefault.accounts[0]?.id, '1');

    // Capacity readings(accounts) propagates accounts.claude: "signed-in" through subprocess run.mts.
    const capRead = readings(accountsMap(resolvedSignedIn.accounts)).usage(['claude']);
    assert.equal(capRead[0]?.reader, 'claude get_usage');
    assert.equal(capRead[0]?.state, 'read');

    // modelLine / pickReviewer honors accounts.claude: "signed-in" (Claude 60% room > Codex 50% room -> Claude) vs default cswap (5% room < Codex 50% room -> Codex).
    const cfgReviewSignedIn = userCfg(join(root, 'review-signed-in'), { agents: ['claude', 'codex'], models: { review: ['frontier'] }, accounts: { claude: 'signed-in' } });
    const cfgReviewDefault = userCfg(join(root, 'review-default'), { agents: ['claude', 'codex'], models: { review: ['frontier'] } });
    const resReviewSignedIn = resolveConfig({ project: null, skipProject: true, env: { XDG_CONFIG_HOME: cfgReviewSignedIn, PATH: bin } });
    const resReviewDefault = resolveConfig({ project: null, skipProject: true, env: { XDG_CONFIG_HOME: cfgReviewDefault, PATH: bin } });
    assert.match(modelLine(resReviewSignedIn, 'claude'), /reviewers claude /);
    assert.match(modelLine(resReviewDefault, 'claude'), /reviewers codex /);

    const syncDefault = readAccounts(['claude'], accountsMap(withCswap.accounts));
    assert.equal(syncDefault[0]?.reader, 'cswap');
    assert.equal(syncDefault[0]?.state, 'read');

    // cswap check reads only account numbers and usageStatus, never leaking emails.
    const checked = await checkAccounts('claude', { claude: 'cswap' });
    assert.deepEqual(checked, {
      provider: 'cswap',
      state: 'read',
      accounts: [{ id: '1', status: 'ok' }, { id: '2', status: 'relogin_required' }],
    });
    assert.ok(!JSON.stringify(checked).includes('secret@'));
    assert.ok(!JSON.stringify(checked).includes('private@'));

    // signed-in has no login check and returns skipped.
    const skippedCheck = await checkAccounts('claude', { claude: 'signed-in' });
    assert.equal(skippedCheck.state, 'skipped');
  } finally {
    process.env['PATH'] = oldPath;
  }

  // 3. Invalid accounts provider, project config, and local config are refused.
  const cfgBad = userCfg(join(root, 'bad-provider'), { accounts: { codex: 'cswap' } });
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
    ['read', '--provider', 'codex=cswap', 'codex'],
    ['read', '--provider', 'claude=cswap', '--provider', 'claude=signed-in', 'claude'],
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
  const H = 3_600_000;
  const NOW = Date.parse('2026-12-16T10:00:00Z');
  const acct = (id: number, { active = false, disabled = false, status = 'ok', age = 30, p5 = 10, r5 = NOW + 4 * H, p7 = 40, r7 = NOW + 24 * H, models = {}, lines = { fiveHour: 90, weekly: 95 } }: Reading = {}): Account => ({
    agent: 'claude',
    id: String(id),
    active,
    disabled,
    status,
    age,
    five: { pct: p5, resetsAt: r5 },
    seven: { pct: p7, resetsAt: r7 },
    models,
    ...(lines === null ? {} : { lines }),
  });

  // 1. Pace picking: weekly room divided by hours to reset among accounts under 5-hour line.
  // Slot 1 active: 55/120 = 0.458/h; Slot 2: 45/10 = 4.5/h; Slot 3: over 5h line (excluded); Slot 4: 75/25 = 3.0/h; Slot 5: disabled (excluded).
  const pool = usage(
    acct(1, { active: true, p5: 10, p7: 40, r7: NOW + 120 * H }),
    acct(2, { p5: 20, p7: 50, r7: NOW + 10 * H }),
    acct(3, { p5: 90, p7: 10, r7: NOW + 5 * H }),
    acct(4, { p5: 0, p7: 20, r7: NOW + 25 * H }),
    acct(5, { disabled: true, p5: 0, p7: 0, r7: NOW + 2 * H }),
    acct(6, { status: 'relogin_required', p5: 0, p7: 0, r7: NOW + 2 * H }),
    acct(7, { age: 3600, p5: 0, p7: 0, r7: NOW + 2 * H }),
    acct(8, { lines: null, p5: 0, p7: 0, r7: NOW + 2 * H }),
  );
  assert.deepEqual(pickAccount('claude', pool, { claude: 'cswap' }, { model: 'opus', now: NOW }), { id: '2', active: false, provider: 'cswap' });
  // Spreading concurrent starts: with 1 worker on slot 2 (4.5/2 = 2.25), slot 4 (3.0/1 = 3.0) wins.
  assert.deepEqual(pickAccount('claude', pool, { claude: 'cswap' }, { model: 'opus', now: NOW, running: { 2: 1 } }), { id: '4', active: false, provider: 'cswap' });
  // With 1 worker on both slot 2 and slot 4, slot 2 (2.25) beats slot 4 (1.5).
  assert.deepEqual(pickAccount('claude', pool, { claude: 'cswap' }, { model: 'opus', now: NOW, running: { 2: 1, 4: 1 } }), { id: '2', active: false, provider: 'cswap' });
  // Model-scoped weekly window at/over line disqualifies slot 2 for opus, but not for sonnet.
  const modelPool = usage(
    acct(1, { active: true, p7: 60, r7: NOW + 48 * H }),
    acct(2, { p7: 20, r7: NOW + 10 * H, models: { opus: { five: null, seven: { pct: 95, resetsAt: NOW + 10 * H } } } }),
  );
  assert.deepEqual(pickAccount('claude', modelPool, { claude: 'cswap' }, { model: 'opus', now: NOW }), { id: '1', active: true, provider: 'cswap' });
  assert.deepEqual(pickAccount('claude', modelPool, { claude: 'cswap' }, { model: 'sonnet', now: NOW }), { id: '2', active: false, provider: 'cswap' });
  // No look-ahead fallback past a 5-hour line: when active slot 1 is over its weekly line and slot 2 is past its 5h line (even resetting within 2h), pick returns null.
  const lookAheadPool = usage(
    acct(1, { active: true, p5: 10, p7: 98, r7: NOW + 48 * H }),
    acct(2, { p5: 92, r5: NOW + 30 * 60_000, p7: 30, r7: NOW + 24 * H }),
  );
  assert.equal(pickAccount('claude', lookAheadPool, { claude: 'cswap' }, { model: 'opus', now: NOW }), null);
  // accounts.claude: "signed-in" never picks a cswap account.
  assert.equal(pickAccount('claude', pool, { claude: 'signed-in' }, { model: 'opus', now: NOW }), null);

  // 2. plain.mts + terminal.mts with fake cswap & claude: --require-session, --settings, --plugin-dir, resume/nudge, continue, sessionOf, email redaction, and refusals.
  const bin = join(root, 'bin');
  mkdirSync(bin, { recursive: true });
  const cswapLog = join(root, 'cswap-calls.log');
  const claudeLog = join(root, 'claude-calls.log');
  const fakeCswap = `#!/bin/sh
if [ "$1" = "config" ]; then
  echo '{"schemaVersion":1,"settings":[{"key":"autoswitch.threshold","value":90},{"key":"autoswitch.weeklyThreshold","value":95}]}'
  exit 0
fi
if [ "$1" = "list" ]; then
  /bin/cat "$FAKE_CSWAP_LIST"
  exit 0
fi
if [ "$1" = "run" ]; then
  slot="$2"
  req="$3"
  sep="$4"
  if [ "$req" != "--require-session" ] || [ "$sep" != "--" ]; then
    echo "missing --require-session --" >&2
    exit 2
  fi
  if [ "$slot" = "1" ]; then
    echo "Error: Account-1 (secret-active@example.com) is the active default login" >&2
    exit 1
  fi
  shift 4
  printf '%s\\t%s\\t%s\\n' "$slot" "\${CLAUDE_CONFIG_DIR:-UNSET}" "$*" >> ${JSON.stringify(cswapLog)}
  exec ${JSON.stringify(join(bin, 'claude'))} "$@"
fi
exit 2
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
  writeFileSync(join(bin, 'cswap'), fakeCswap, { mode: 0o755 });
  writeFileSync(join(bin, 'claude'), fakeClaude, { mode: 0o755 });
  chmodSync(join(bin, 'cswap'), 0o755);
  chmodSync(join(bin, 'claude'), 0o755);

  const clone = clonedRepo(root);
  const stateHome = join(root, 'state-plain');
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env['PATH']}`, XDG_STATE_HOME: stateHome, CLAUDE_CONFIG_DIR: join(root, 'preset-claude'), CODEX_HOME: codexHome(), CEDARLOOM_LINGER_MS: '50' };
  const brief = join(root, 'brief.md');
  writeFileSync(brief, 'nudge-me\n');

  // plain.mts start with --account 2: runs plugin list, the check that CedarLoom loads, initial turn AND nudge resume through cswap run 2 --require-session -- with --settings and --plugin-dir, strips CLAUDE_CONFIG_DIR, disables profile cedarloom@cedarloom, and formats status.session.open.
  const started = JSON.parse(execFileSync(process.execPath, [PLAIN, 'start', '--repo', clone, '--branch', 'feat/acc-2', '--base', 'main', '--brief-file', brief, '--agent', 'claude', '--permission-mode', 'auto', '--model', 'opus', '--account', '2', '--accounts-provider', 'cswap', '--sandbox', 'none'], { env, encoding: 'utf8' }));
  let st = null;
  for (let i = 0; i < 60; i++) {
    st = JSON.parse(execFileSync(process.execPath, [PLAIN, 'status', started.job], { env, encoding: 'utf8' }));
    if (st.status !== 'running') break;
    await sleep(100);
  }
  assert.equal(st.status, 'done');
  assert.equal(st.result.summary, 'resumed');
  assert.equal(st.session.open, `cd '${started.worktree}' && cswap run 2 -- --resume 11111111-1111-4111-8111-111111111111`);
  // A job that 0.59.0 started names its cswap account and no provider: it keeps its link.
  const record = join(stateHome, 'cedarloom', 'session', 'plain', started.job, 'job.json');
  const { accountsProvider, ...older } = JSON.parse(readFileSync(record, 'utf8'));
  assert.equal(accountsProvider, 'cswap');
  writeFileSync(record, JSON.stringify(older));
  assert.deepEqual(JSON.parse(execFileSync(process.execPath, [PLAIN, 'status', started.job], { env, encoding: 'utf8' })).session, st.session);

  const settings = JSON.parse(readFileSync(join(stateHome, 'cedarloom', 'session', 'plain', started.job, 'settings.json'), 'utf8'));
  assert.deepEqual(settings.enabledPlugins, { 'cedarloom@cedarloom': false, 'extra@market': false });

  const calls = readFileSync(cswapLog, 'utf8').trim().split('\n').map((l) => l.split('\t'));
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

  // plain.mts continue with --account 4 runs through cswap run 4 --require-session --.
  const brief2 = join(root, 'brief2.md');
  writeFileSync(brief2, 'continued-work\n');
  const cont = JSON.parse(execFileSync(process.execPath, [PLAIN, 'continue', started.job, '--agent', 'claude', '--permission-mode', 'auto', '--model', 'opus', '--account', '4', '--accounts-provider', 'cswap', '--sandbox', 'none', '--brief-file', brief2], { env, encoding: 'utf8' }));
  for (let i = 0; i < 60; i++) {
    st = JSON.parse(execFileSync(process.execPath, [PLAIN, 'status', cont.job], { env, encoding: 'utf8' }));
    if (st.status !== 'running') break;
    await sleep(100);
  }
  assert.equal(st.status, 'done');
  assert.equal(st.session.open, `cd '${cont.worktree}' && cswap run 4 -- --resume 22222222-2222-4222-8222-222222222222`);
  const afterCont = readFileSync(cswapLog, 'utf8').trim().split('\n').slice(4).map((l) => l.split('\t'));
  assert.ok(afterCont.some((c) => c[0] === '4' && c[2]?.includes(`--plugin-dir ${PLUGIN_ROOT}`)));
  execFileSync(process.execPath, [PLAIN, 'stop', cont.job], { env, encoding: 'utf8' });

  // The plugin folders of an account's worker must load too.
  const unloaded = spawnSync(process.execPath, [PLAIN, 'start', '--repo', clone, '--branch', 'feat/acc-3', '--base', 'main', '--brief-file', brief2, '--agent', 'claude', '--permission-mode', 'auto', '--account', '2', '--accounts-provider', 'cswap', '--sandbox', 'none'], { env: { ...env, FAKE_CHECKED: unmet('cedarloom@inline') }, encoding: 'utf8' });
  assert.equal(unloaded.status, 3);
  assert.match(unloaded.stderr, /refused start: Claude Code would run the worker without CedarLoom: Dependency "cedarloom-skills@cedarloom-skills" is disabled/);

  // Active slot refusal via workerSettings redacts cswap stderr (never leaks email).
  const activeFail = spawnSync(process.execPath, [PLAIN, 'start', '--repo', clone, '--branch', 'feat/acc-1', '--base', 'main', '--brief-file', brief2, '--agent', 'claude', '--permission-mode', 'auto', '--account', '1', '--accounts-provider', 'cswap', '--sandbox', 'none'], { env, encoding: 'utf8' });
  assert.equal(activeFail.status, 2);
  assert.match(activeFail.stderr, /plugin list on account 1 of cswap failed with exit status 1/);
  assert.ok(!activeFail.stderr.includes('secret-active@example.com'), activeFail.stderr);

  // --account validation refusals (invalid slot, leading-dash flag injection, non-claude, sandbox srt before credentials).
  writeFileSync(join(bin, 'agy'), `#!/bin/sh\n${AGY_LISTS}\n`, { mode: 0o755 });
  const refusals: [extra: string[], pattern: RegExp][] = [
    [['--agent', 'claude', '--account=-2', '--accounts-provider', 'cswap', '--sandbox', 'none'], /usage: --account must be an account id/],
    [['--agent', 'claude', '--account=--help', '--accounts-provider', 'cswap', '--sandbox', 'none'], /usage: --account must be an account id/],
    [['--agent', 'claude', '--account', '2', '--sandbox', 'none'], /usage: --account and --accounts-provider go together/],
    [['--agent', 'claude', '--account', '2', '--accounts-provider', 'signed-in', '--sandbox', 'none'], /usage: accounts provider signed-in wraps no command/],
    [['--agent', 'codex', '--account', '2', '--accounts-provider', 'cswap', '--sandbox', 'none'], /usage: --account is for claude only/],
    [['--agent', 'antigravity', '--account', '2', '--accounts-provider', 'cswap', '--sandbox', 'none'], /usage: --account is for claude only/],
    [['--agent', 'claude', '--account', '2', '--accounts-provider', 'cswap', '--sandbox', 'srt'], /usage: --account requires --sandbox none, not srt/],
  ];
  for (const [extra, pattern] of refusals) {
    const r = spawnSync(process.execPath, [PLAIN, 'start', '--repo', clone, '--branch', 'feat/bad', '--base', 'main', '--brief-file', brief2, '--permission-mode', 'auto', ...extra], { env, encoding: 'utf8' });
    assert.equal(r.status, 2, `${extra.join(' ')}: ${r.stderr}`);
    assert.match(r.stderr, pattern, extra.join(' '));
  }
  // A slot cswap does not take refuses the start at its wrap.
  const badSlot = spawnSync(process.execPath, [PLAIN, 'start', '--repo', clone, '--branch', 'feat/bad', '--base', 'main', '--brief-file', brief2, '--permission-mode', 'auto', '--agent', 'claude', '--account', '0', '--accounts-provider', 'cswap', '--sandbox', 'none'], { env, encoding: 'utf8' });
  assert.equal(badSlot.status, 3, badSlot.stderr);
  assert.match(badSlot.stderr, /refused start: accounts provider cswap wrap failed/);
  // An extension's wrap that breaks core's schema refuses the start and names the provider.
  installSessionProvider('console.log(JSON.stringify({ file: "relative", args: [] }));\n', { id: 'pool', provider: 'acc', capability: 'accounts', env });
  const badWrap = spawnSync(process.execPath, [PLAIN, 'start', '--repo', clone, '--branch', 'feat/bad', '--base', 'main', '--brief-file', brief2, '--permission-mode', 'auto', '--agent', 'claude', '--account', 'a1', '--accounts-provider', 'pool/acc', '--sandbox', 'none'], { env, encoding: 'utf8' });
  assert.equal(badWrap.status, 3, badWrap.stderr);
  assert.match(badWrap.stderr, /refused start: accounts provider pool\/acc wrap failed: .*output failed schema/);
  const contSrt = spawnSync(process.execPath, [PLAIN, 'continue', cont.job, '--agent', 'claude', '--permission-mode', 'auto', '--account', '2', '--accounts-provider', 'cswap', '--sandbox', 'srt'], { env, encoding: 'utf8' });
  assert.equal(contSrt.status, 2, contSrt.stderr);
  assert.match(contSrt.stderr, /usage: --account requires --sandbox none, not srt/);

  // terminal.mts with --account 2 unsets CLAUDE_CONFIG_DIR and execs cswap run 2 --require-session -- with --plugin-dir.
  const termLauncher = join(root, 'term-launcher.sh');
  const termScriptOut = join(root, 'term-script.path');
  writeFileSync(termLauncher, `#!/bin/sh\necho "$1" > ${JSON.stringify(termScriptOut)}\n/bin/sh "$1" &\n`, { mode: 0o755 });
  chmodSync(termLauncher, 0o755);
  const termStarted = JSON.parse(execFileSync(process.execPath, [TERMINAL, 'start', '--repo', clone, '--branch', 'feat/term-2', '--base', 'main', '--brief-file', brief2, '--agent', 'claude', '--permission-mode', 'auto', '--model', 'opus', '--account', '2', '--accounts-provider', 'cswap', '--terminal-command', JSON.stringify([termLauncher])], { env, encoding: 'utf8' }));
  const runSh = readFileSync(readFileSync(termScriptOut, 'utf8').trim(), 'utf8');
  assert.ok(runSh.includes('unset CLAUDE_CONFIG_DIR'), runSh);
  assert.ok(runSh.includes(`exec '${join(bin, 'cswap')}' 'run' '2' '--require-session' '--'`), runSh);
  assert.ok(runSh.includes(`'--plugin-dir' '${PLUGIN_ROOT}'`), runSh);
  assert.ok(termStarted.job);

  // 3. End-to-end watcher poll: picks highest-pace non-active slot, spreads second start to next slot, runs active-best slot without --account, and clears stale account on continueLimited.
  const runWatcherPoll = ({ listAccounts, issues, initialJobs, extraCfg = {} }: { listAccounts: object[]; issues: number[]; initialJobs?: (provider: string) => object[]; extraCfg?: object }) => {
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
    const listFile = join(wRoot, 'cswap-list.json');
    writeFileSync(listFile, JSON.stringify({ schemaVersion: 1, accounts: listAccounts }));
    writeFileSync(join(wBin, 'cswap'), fakeCswap.replaceAll('"$FAKE_CSWAP_LIST"', JSON.stringify(listFile)), { mode: 0o755 });
    writeFileSync(join(wBin, 'claude'), fakeClaude, { mode: 0o755 });
    const head = `{"target":{"oid":"${'d'.repeat(40)}","statusCheckRollup":{"state":"SUCCESS"},"history":{"nodes":[]}}}`;
    const listed = issues.map((n, i) => ({ number: n, title: `Issue ${n}`, labels: [{ name: LABELS.ready }], createdAt: `2026-12-0${i + 1}T00:00:00Z`, updatedAt: '2026-12-09T00:00:00Z', body: SPEC }));
    const full = (n: number, i: number) => ({ number: n, title: `Issue ${n}`, state: 'OPEN', labels: [{ name: LABELS.ready }], repo: 'o/r', pullRequest: false, author: 'me', association: 'OWNER', body: SPEC, at: `2026-12-0${i + 1}T00:00:00Z`, url: `https://github.com/o/r/issues/${n}` });
    writeFileSync(join(wBin, 'gh'), `#!/bin/sh
cat > /dev/null
case "$*" in
  "api user --jq .login") echo me ;;
  *"r0: repository"*) echo '{"data":{"r0":{"defaultBranchRef":${head}}}}' ;;
  *defaultBranchRef*) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main",${head.slice(1, -1)}},"f0":null,"f1":null,"f2":null,"f3":null}}}' ;;
  *closedByPullRequestsReferences*) echo '{"data":{"repository":{"issue":{"state":"OPEN","labels":{"nodes":[]},"closedByPullRequestsReferences":{"nodes":[]}}}}}' ;;
  "issue list -R o/r"*) printf '%s\\n' '${JSON.stringify(listed).replaceAll("'", "'\\''")}' ;;
  *collaborators/me/permission*) echo '{"permission":"admin"}' ;;
  *timeline*) echo '{"event":"labeled","label":"${LABELS.ready}","actor":"me","at":"2026-12-01T00:00:00Z"}' ;;
  *--slurp*) echo '[[]]' ;;
  *matching-refs*) echo '[]' ;;
${issues.map((n, i) => `  "api repos/o/r/issues/${n} --jq"*) printf '%s\\n' '${JSON.stringify(full(n, i)).replaceAll("'", "'\\''")}' ;;`).join('\n')}
  "pr list"*) echo '${initialJobs ? '[{"number":7,"headRefName":"feat/7-x","isCrossRepository":false}]' : '[]'}' ;;
  *) ;;
esac
`, { mode: 0o755 });
    chmodSync(join(wBin, 'cswap'), 0o755);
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
      workerPermissionMode: 'bypassPermissions',
      flow: { select: [{ when: {}, template: 'build-first' }], triggers: { build: { enabled: true } } },
      models: { build: [{ agent: 'claude', model: 'opus', effort: 'high' }] },
      watch: { repos: { 'o/r': { path: wRepo } } },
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

  const isoFromNow = (hours: number) => new Date(Date.now() + hours * H).toISOString();
  // Two ready issues: slot 2 (45/10 = 4.5/h) wins first, then slot 4 (75/25 = 3.0/h > 4.5/2 = 2.25/h) wins second.
  const spread = runWatcherPoll({
    issues: [101, 102],
    listAccounts: [
      { number: 1, active: true, usageStatus: 'ok', usageAgeSeconds: 10, usage: { fiveHour: { pct: 10, resetsAt: isoFromNow(4) }, sevenDay: { pct: 40, resetsAt: isoFromNow(120) } } },
      { number: 2, active: false, usageStatus: 'ok', usageAgeSeconds: 10, usage: { fiveHour: { pct: 20, resetsAt: isoFromNow(4) }, sevenDay: { pct: 50, resetsAt: isoFromNow(10) } } },
      { number: 4, active: false, usageStatus: 'ok', usageAgeSeconds: 10, usage: { fiveHour: { pct: 0, resetsAt: isoFromNow(4) }, sevenDay: { pct: 20, resetsAt: isoFromNow(25) } } },
    ],
  });
  const spreadStarts = spread.calls.filter((c) => c[0] === 'start');
  assert.equal(spreadStarts.length, 2);
  assert.equal(spreadStarts[0][spreadStarts[0].indexOf('--account') + 1], '2');
  assert.equal(spreadStarts[1][spreadStarts[1].indexOf('--account') + 1], '4');
  assert.equal(spreadStarts[0][spreadStarts[0].indexOf('--accounts-provider') + 1], 'cswap');
  assert.deepEqual(spread.jobs.map((j: { account?: string }) => j.account), ['2', '4']);

  // Active slot 1 has highest pace (85/10 = 8.5/h vs slot 2 20/100 = 0.2/h): watcher omits --account so plain claude runs directly, while recording account '1'.
  const activeBest = runWatcherPoll({
    issues: [201],
    listAccounts: [
      { number: 1, active: true, usageStatus: 'ok', usageAgeSeconds: 10, usage: { fiveHour: { pct: 10, resetsAt: isoFromNow(4) }, sevenDay: { pct: 10, resetsAt: isoFromNow(10) } } },
      { number: 2, active: false, usageStatus: 'ok', usageAgeSeconds: 10, usage: { fiveHour: { pct: 10, resetsAt: isoFromNow(4) }, sevenDay: { pct: 75, resetsAt: isoFromNow(100) } } },
    ],
  });
  const [activeStart] = activeBest.calls.filter((c) => c[0] === 'start');
  assert.equal(activeStart.includes('--account'), false, activeStart.join(' '));
  assert.deepEqual(activeBest.jobs.map((j: { account?: string }) => j.account), ['1']);

  // continueLimited onto codex clears stale Claude account '2' and passes no --account.
  const contPoll = runWatcherPoll({
    issues: [],
    listAccounts: [
      { number: 1, active: true, usageStatus: 'ok', usageAgeSeconds: 10, usage: { fiveHour: { pct: 10, resetsAt: isoFromNow(4) }, sevenDay: { pct: 40, resetsAt: isoFromNow(120) } } },
    ],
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

test('pick skips an account past its own line', () => {
  const H = 3_600_000;
  const NOW = Date.parse('2026-12-16T10:00:00Z');
  const acct = (id: number, { active = false, p5, r5, p7 = 30, r7 = NOW + 24 * H, lines }: Reading & { p5: number; r5: number; lines: Lines }): Account => ({
    agent: 'claude',
    id: String(id),
    active,
    disabled: false,
    status: 'ok',
    age: 10,
    five: { pct: p5, resetsAt: r5 },
    seven: { pct: p7, resetsAt: r7 },
    models: {},
    lines,
  });

  // Account 1 is at its 90% line; account 2 has its own 60% line at 85% resetting in 90 minutes (within the 2h look-ahead). Neither qualifies.
  const allPastOwnLine = usage(
    acct(1, { active: true, p5: 90, r5: NOW + 3 * H, lines: { fiveHour: 90, weekly: 95 } }),
    acct(2, { p5: 85, r5: NOW + 90 * 60_000, lines: { fiveHour: 60, weekly: 95 } }),
  );
  assert.equal(pickAccount('claude', allPastOwnLine, { claude: 'cswap' }, { model: 'opus', now: NOW }), null);

  // Account 2 at exact boundary (60% >= 60%) is skipped; account 3 under its own line is picked instead.
  const withEligible = usage(
    acct(2, { p5: 60, r5: NOW + 30 * 60_000, p7: 5, r7: NOW + 10 * H, lines: { fiveHour: 60, weekly: 95 } }),
    acct(3, { p5: 59, r5: NOW + 4 * H, p7: 40, r7: NOW + 24 * H, lines: { fiveHour: 60, weekly: 95 } }),
  );
  assert.deepEqual(pickAccount('claude', withEligible, { claude: 'cswap' }, { model: 'opus', now: NOW }), { id: '3', active: false, provider: 'cswap' });

  // Once account 2's 5-hour window has already reset (resetsAt <= now), effective 5-hour usage is 0% and it becomes eligible.
  const afterReset = usage(
    acct(2, { p5: 85, r5: NOW, lines: { fiveHour: 60, weekly: 95 } }),
  );
  assert.deepEqual(pickAccount('claude', afterReset, { claude: 'cswap' }, { model: 'opus', now: NOW }), { id: '2', active: false, provider: 'cswap' });
});

test('accounts: a cswap api-key account parses to kind api-key without windows, and a subscription account carries none', () => {
  const list = JSON.stringify({ schemaVersion: 1, accounts: [
    { number: 1, active: true, usageStatus: 'ok', usageAgeSeconds: 1, usage: { fiveHour: { pct: 1, resetsAt: '2026-12-16T12:00:00Z' }, sevenDay: { pct: 2, resetsAt: '2026-12-20T12:00:00Z' } } },
    { number: 2, active: false, usageStatus: 'api_key' },
  ] });
  const [subscription, key] = parseCswap(list, { threshold: 90, weeklyThreshold: 95 });
  assert.ok(subscription && key);
  assert.deepEqual([subscription.kind, key.kind, key.five, key.seven], [undefined, 'api-key', null, null]);
});
