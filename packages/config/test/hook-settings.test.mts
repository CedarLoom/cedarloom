import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { hookSettings } from '../src/hook-settings.mts';

const PASSING = { autonomy: { actions: { removals: 'allow', ready: { upTo: 'critical', answer: 'allow' } } } };

// The settings of a project whose user config and project config hold these texts.
function load(t: TestContext, user: string, project: string) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'cedarloom-hook-settings-')));
  const folder = join(root, 'project');
  mkdirSync(folder);
  mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), user);
  writeFileSync(join(folder, 'cedarloom.json'), project);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return hookSettings(folder, { HOME: root, XDG_CONFIG_HOME: join(root, 'config') });
}

void test('hook settings: an action and the ready label pass where the user config allows them', (t) => {
  const settings = load(t, JSON.stringify(PASSING), '{}');
  assert.equal(settings.passes('removals'), true);
  assert.equal(settings.passes('release'), false);
  assert.equal(settings.ready({ repo: 'acme/site', labels: [] }, 'medium').answer, 'allow');
});

void test('hook settings: no action passes while the project config or the user config is refused', (t) => {
  for (const [user, project] of [[JSON.stringify(PASSING), '{"mode":"here"}'], [JSON.stringify({ ...PASSING, mode: 'nowhere' }), '{}']] as const) {
    const settings = load(t, user, project);
    assert.equal(settings.passes('removals'), false);
    assert.deepEqual(settings.ready({ repo: 'acme/site', labels: [] }, 'medium'), { answer: 'ask', level: 'none' });
  }
});
