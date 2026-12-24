// A direct run of an installed extension's file, past cedarloom ext run. The commands are judged, never run.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { decideHook } from './guard-helper.mts';

// A home with the extension acme in its store, links to it in the folder work, and the guard's answers there.
function installed() {
  const home = mkdtempSync(join(tmpdir(), 'guard-extension-run-')), work = join(home, 'work');
  const store = join(home, '.local', 'state', 'cedarloom', 'extensions'), folder = join(store, 'acme'), bin = join(folder, 'bin');
  mkdirSync(bin, { recursive: true });
  mkdirSync(work);
  // Names that a reader, a wrapper and the cedarloom command have too.
  for (const file of ['tool', 'sync.mjs', 'cat', 'env', 'watch', 'ext.mjs']) writeFileSync(join(bin, file), '');
  const output = { type: 'object' };
  const manifest = { id: 'acme', commands: [{ name: 'report', argv: ['bin/tool', 'report'], output }], actions: [{ name: 'clear', argv: ['bin/tool', 'clear'], output }, { name: 'sync', argv: ['bin/sync.mjs'], output }] };
  writeFileSync(join(store, 'extensions.json'), JSON.stringify({ acme: { manifest } }));
  symlinkSync(folder, join(work, 'link'));
  symlinkSync(bin, join(work, 'deep'));
  symlinkSync(join(bin, 'sync.mjs'), join(work, 'mine'));
  const env = { HOME: home, XDG_CONFIG_HOME: undefined, XDG_STATE_HOME: undefined, CEDARLOOM_STATE_DIR: undefined };
  return { folder, shell: (command: string, cwd = work, more = {}) => decideHook(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd, tool_input: { command } }), { env: { ...env, ...more } }) };
}
const RULE = / \[cedarloom-ext-run\]$/;

test('guard extension run: a file of an installed extension run by its path is refused, and the refusal names the ext run call', async () => {
  const { folder, shell } = installed();
  const sync = /Run it with `cedarloom ext run acme sync`\./;
  for (const command of [
    `${folder}/bin/sync.mjs`,
    '../.local/state/cedarloom/extensions/acme/bin/sync.mjs',
    '~/.local/state/cedarloom/extensions/acme/bin/sync.mjs',
    `cd ${folder} && ./bin/sync.mjs`,
    `node ${folder}/bin/sync.mjs --now`,
    `node --import=${folder}/bin/sync.mjs x.mjs`,
    `python3 ${folder}/bin/sync.mjs`,
    `. ${folder}/bin/sync.mjs`,
    `echo a; nohup env A=1 ${folder}/bin/sync.mjs | tail -1`,
    'link/bin/sync.mjs',
    './mine',
    'node mine',
    'bash mine',
    'bash mine -c now',
    '$P mine',
    '"$P" -x mine',
    'bash -c -e ./mine',
    'bash "$X" ./mine',
    'bash -- ./mine -c',
    'bash --rcfile mine -ic ls',
    'perl -w mine',
    'uv run mine',
    'deep/sync.mjs',
    "bash -c './mine --now'",
  ]) {
    const refusal = await shell(command) ?? '';
    assert.match(refusal, RULE, command);
    assert.match(refusal, sync, command);
  }
  assert.match(await shell('bin/sync.mjs', folder) ?? '', RULE);
  // Several share a program: the one whose words the call has, else each.
  assert.match(await shell('link/bin/tool clear') ?? '', /Run it with `cedarloom ext run acme clear`\./);
  assert.match(await shell('link/bin/tool') ?? '', /Run it with `cedarloom ext run acme report` or `cedarloom ext run acme clear`\./);
});

test('guard extension run: a file of a built-in extension run by its path is refused as one of an installed extension is', async () => {
  const { shell } = installed(), cswap = fileURLToPath(new URL('../../../extensions/cswap', import.meta.url));
  const refusal = await shell(`node ${cswap}/bin/cswap.mts use`) ?? '';
  assert.match(refusal, RULE);
  assert.match(refusal, /Run it with `cedarloom ext run cswap use`\./);
  assert.equal(await shell(`cat ${cswap}/bin/cswap.mts`), null);
  // The one of another installed plugin too.
  const other = join(mkdtempSync(join(tmpdir(), 'guard-other-plugin-')), 'node_modules/@cedarloom/extension-cswap/bin');
  mkdirSync(other, { recursive: true });
  writeFileSync(join(other, 'cswap.mjs'), '');
  assert.match(await shell(`node ${other}/cswap.mjs use`) ?? '', RULE);
});

test('guard extension run: a file named as a program the guard knows is judged by where its path leads', async () => {
  const { folder, shell } = installed();
  for (const command of [`${folder}/bin/cat x`, 'link/bin/cat x', 'nohup link/bin/cat x', 'link/bin/env x', 'nohup link/bin/env x', 'nohup link/bin/env -S true', 'A=1 link/bin/watch x', 'link/bin/ext.mjs go', 'node link/bin/ext.mjs go', 'sh -c "link/bin/env x"', 'echo "$(link/bin/cat x)"', 'xargs link/bin/cat', 'xargs -I{} link/bin/cat {}', `cd ${folder}/bin; ./cat x`]) assert.match(await shell(command) ?? '', RULE, command);
  // A name the shell or xargs fills in, or one without its extension, below a folder of the extension; and the folder itself.
  for (const command of ['ls link/bin | xargs -I{} node link/bin/{}', 'ls link/bin | xargs -I{} link/bin/{}', 'node link/bin/*.mjs', 'node link/*/sync.mjs', 'node link/bin/sync', 'node link']) assert.match(await shell(command) ?? '', RULE, command);
  assert.match(await shell('bin/cat x', folder, { CEDARLOOM_SHELL_FOLDER: 'kept' }) ?? '', RULE);
});

test('guard extension run: reading the store, cedarloom ext run and a write keep their answers', async () => {
  const { folder, shell } = installed();
  for (const command of [`cat ${folder}/bin/tool`, `ls ${folder}`, `cd ${folder} && cat bin/tool && ls`, `cd ${folder} && bash -lc 'ls && cat bin/tool | head -5'`, `cd ${folder} && TMPDIR=/tmp cat bin/tool`, 'ls link/bin | xargs -I{} diff link/bin/tool {}', 'grep -n x link/bin/tool', 'nohup cat link/bin/tool', 'watch cat link/bin/env', "bash -c 'cat link/bin/tool' now", 'node -e "print(link/bin/tool)"', 'node lib/*.mjs', 'cedarloom ext run acme sync', 'cedarloom ext list', 'node x.mjs', './link.mjs']) assert.equal(await shell(command), null, command);
  assert.equal(await shell('npm run extensions', undefined, { CEDARLOOM_SHELL_FOLDER: 'kept' }), null);
  assert.match(await shell(`rm ${folder}/bin/tool`) ?? '', / \[owner-files\]$/);
  assert.match(await shell('cedarloom ext run acme sync --confirm') ?? '', / \[cedarloom-ext-approve\]$/);
});
