import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { accountsMap, modelLine, Refused, resolveConfig } from '../core/config.mts';
import { checkAccounts, readAccount, readAccounts } from '../providers/accounts/run.mts';
import { readings } from '../watcher/capacity.mts';

const RUN = fileURLToPath(new URL('../providers/accounts/run.mts', import.meta.url));

function makeBin(root) {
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

function userCfg(root, doc) {
  const cfgHome = join(root, 'config');
  mkdirSync(join(cfgHome, 'cedarloom'), { recursive: true });
  writeFileSync(join(cfgHome, 'cedarloom', 'cedarloom.json'), JSON.stringify(doc));
  return cfgHome;
}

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

  const oldPath = process.env.PATH;
  try {
    process.env.PATH = bin;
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
    process.env.PATH = oldPath;
  }

  // 3. Invalid accounts provider, project config, and local config are refused.
  const cfgBad = userCfg(join(root, 'bad-provider'), { accounts: { codex: 'cswap' } });
  assert.throws(() => resolveConfig({ project: null, skipProject: true, env: { XDG_CONFIG_HOME: cfgBad, PATH: bin } }), Refused);
  const cfgLocal = userCfg(join(root, 'local-bad'), { repos: { 'acme/app': { accounts: { claude: 'signed-in' } } } });
  assert.throws(() => resolveConfig({ project: null, repo: 'acme/app', skipProject: true, env: { XDG_CONFIG_HOME: cfgLocal, PATH: bin } }), Refused);
  const proj = join(root, 'proj');
  mkdirSync(proj, { recursive: true });
  writeFileSync(join(proj, 'cedarloom.json'), JSON.stringify({ accounts: { claude: 'signed-in' } }));
  assert.throws(() => resolveConfig({ project: proj, env: { XDG_CONFIG_HOME: cfgDefault, PATH: bin } }), Refused);

  // 4. providers/accounts/run.mts rejects invalid CLI arguments with exit 2.
  for (const args of [
    [],
    ['unknown', 'claude'],
    ['read'],
    ['read', 'opencode'],
    ['read', '--provider', 'codex=cswap', 'codex'],
    ['read', '--provider', 'claude=cswap', '--provider', 'claude=signed-in', 'claude'],
    ['read', '--provider', 'badformat', 'claude'],
    ['check', 'claude', 'codex'],
  ]) {
    const res = spawnSync(process.execPath, [RUN, ...args], { encoding: 'utf8' });
    assert.equal(res.status, 2, `${args.join(' ')}: ${res.stderr}`);
  }
});
