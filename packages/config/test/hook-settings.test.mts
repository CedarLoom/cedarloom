import assert from 'node:assert/strict';
import fs, { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { hookSettings } from '../src/hook-settings.mts';

const { openSync } = fs;
const PASSING = { autonomy: { actions: { removals: 'allow', ready: 'allow' } } };

// The settings of a project whose user config and project config hold these texts, and how often its project config was opened since.
function load(t: TestContext, user: string, project: string) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'cedarloom-hook-settings-')));
  const folder = join(root, 'project'), file = join(folder, 'cedarloom.json');
  mkdirSync(folder);
  mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), user);
  writeFileSync(file, project);
  let opened = 0;
  fs.openSync = (...args: Parameters<typeof openSync>) => {
    if (args[0] === file) opened += 1;
    return openSync(...args);
  };
  syncBuiltinESMExports();
  t.after(() => {
    fs.openSync = openSync;
    syncBuiltinESMExports();
    rmSync(root, { recursive: true, force: true });
  });
  return { settings: hookSettings(folder, { HOME: root, XDG_CONFIG_HOME: join(root, 'config') }), opens: () => opened };
}

void test('hook settings: a call that reads two actions and the ready label reads the project config once', (t) => {
  const { settings, opens } = load(t, JSON.stringify(PASSING), '{}');
  assert.equal(settings.passes('removals'), true);
  assert.equal(settings.passes('release'), false);
  assert.equal(settings.ready({ repo: 'acme/site', labels: [] }, 'medium').answer, 'allow');
  assert.equal(opens(), 1);
});

void test('hook settings: no action passes while the project config or the user config is refused', (t) => {
  for (const [user, project] of [[JSON.stringify(PASSING), '{"mode":"here"}'], [JSON.stringify({ ...PASSING, mode: 'nowhere' }), '{}']] as const) {
    const { settings } = load(t, user, project);
    assert.equal(settings.passes('removals'), false);
    assert.deepEqual(settings.ready({ repo: 'acme/site', labels: [] }, 'medium'), { answer: 'ask', level: 'none' });
  }
});
