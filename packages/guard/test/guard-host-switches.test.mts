// The guard on what would stop it or change what it reads: a move of a folder that holds an owner file (packages/guard/src/owner-files.mts),
// and a host's own switches of hooks and plugins (packages/guard/src/host-switches.mts).
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { decideHook } from './guard-helper.mts';

const OWNER = /refused a write of a file only the owner writes/;
const SWITCH = /refused a change that turns CedarLoom's hooks or plugin off/;
type Call = [string, object];

// A home folder with files on the disk, and the guard's answers in a project below it.
function machine(files: Record<string, string>, extra: NodeJS.ProcessEnv = {}) {
  const home = mkdtempSync(join(tmpdir(), 'guard-host-switches-'));
  const cwd = join(home, 'project');
  mkdirSync(cwd);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(home, name)), { recursive: true });
    writeFileSync(join(home, name), text);
  }
  const env = { HOME: home, XDG_CONFIG_HOME: undefined, XDG_STATE_HOME: undefined, CLAUDE_CONFIG_DIR: undefined, CLAUDE_CODE_PLUGIN_CACHE_DIR: undefined, CODEX_HOME: undefined, COPILOT_HOME: undefined, CEDARLOOM_WORKER: undefined, ...extra };
  const ask = (tool_name: string, tool_input: object) => decideHook(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name, cwd, tool_input }), { env });
  return { home, cwd, ask, shell: (command: string) => ask('Bash', { command }) };
}
async function answers<T>(ask: (call: T) => Promise<string | null>, refused: T[], passed: T[], refusal: RegExp) {
  for (const call of refused) assert.match(await ask(call) ?? '', refusal, JSON.stringify(call));
  for (const call of passed) assert.equal(await ask(call), null, JSON.stringify(call));
}

test('guard: a folder that holds an owner file is not moved, removed, replaced or copied over', async () => {
  const { home, shell } = machine({ '.config/cedarloom/cedarloom.json': '{}', '.config/nvim/init.lua': '', '.local/state/cedarloom/watcher/overrides.json': '{}', '.local/bin/tool': '', 'new/cedarloom/a': '', 'new/nvim/a': '' });
  symlinkSync(join(home, '.config'), join(home, 'settings'));
  await answers(shell, [
    'mv ~/.config ~/old', 'mv ~/.config/cedarloom ~/old', 'rm -rf ~/.config/cedarloom', 'rm -r ../.local/state', 'cd ~/.config && mv cedarloom old',
    'cp -R ~/new/. ~/.config/', 'cp -R ~/new/cedarloom ~/.config', 'mv ~/new/cedarloom ~/settings/', 'mv -t ~/.config ~/new/cedarloom',
    'rsync -a ~/new/ ~/.config/', 'ditto ~/new ~/.config', 'ln -sfn ~/new ~/settings', 'cp cedarloom.json ~/settings/cedarloom/',
  ], [
    'cp -R ~/.config backup', 'cp -R ~/new/nvim ~/.config/', 'rm -rf ~/.config/nvim', 'mv ~/.local/bin/tool ~/tool', 'ln -s ~/.config link', 'rm -rf dist',
    'mv ~/new/nvim/ ~/.config/', ...(process.platform === 'linux' ? ['cp -R ~/new/nvim/ ~/.config/'] : []), 'cp -R ~/new/. out/', 'cp notes.txt ~/', 'rsync -a ~/new/nvim ~/.config/', 'mkdir -p ~/.config/nvim/lua',
  ], OWNER);
  await answers(machine({}).shell, ['ln -s ~/new ~/.config/cedarloom', 'ln -s ~/new ~/.config'], ['ln -s ~/new ~/.config/nvim'], OWNER);
});

const ENABLED = '{\n  "model": "opus",\n  "enabledPlugins": { "cedarloom@cedarloom": true }\n}\n';
const CODEX = 'model = "gpt"\n\n[plugins."cedarloom@cedarloom"]\nenabled = true\n';
const OPENCODE = '{ "plugins": ["../../clone/cedarloom"] }\n';
// A folder of the plugin's OpenCode build, below the home folder.
const CLONE = { 'clone/cedarloom/package.json': '{ "name": "cedarloom" }', 'clone/cedarloom/hooks/opencode.mjs': '' };
const OPENCODE_NOTED = `// cedarloom setup\n{\n  "model": "a", /* cedarloom */\n  "plugins": ["../../clone/cedarloom"],\n}\n`;

test('guard: a file tool sets any host setting but one that turns the hooks or the plugin off', async () => {
  const { home, cwd, ask } = machine({ '.claude/settings.json': ENABLED, 'project/.claude/settings.json': '{ "disableAllHooks": true, "model": "opus" }', '.codex/config.toml': CODEX, '.config/opencode/opencode.json': OPENCODE, '.config/opencode/opencode.jsonc': OPENCODE_NOTED, ...CLONE, 'project/notes.txt': 'a\n' });
  const user = join(home, '.claude', 'settings.json'), local = join(cwd, '.claude', 'settings.local.json');
  const patch = (path: string, ...lines: string[]): Call => ['apply_patch', { command: ['*** Begin Patch', `*** Update File: ${path}`, '@@', ...lines, '*** End Patch'].join('\n') }];
  const codex = join(home, '.codex', 'config.toml'), opencode = join(home, '.config', 'opencode', 'opencode.json');
  // A patch of several files, each section as its header and lines.
  const files = (...lines: string[]): Call => ['apply_patch', { command: ['*** Begin Patch', ...lines, '*** End Patch'].join('\n') }];
  await answers((call: Call) => ask(...call), [
    ['Write', { file_path: local, content: '{ "disableAllHooks": true }' }],
    ['Write', { file_path: '.claude/settings.local.json', content: '{ "disable\\u0041llHooks": true }' }],
    ['Write', { file_path: local, content: '\uFEFF{ "disable\\u0041llHooks": true }' }],
    ['Write', { file_path: local, content: '{ "enabledPlugins": { "cedarloom@cedarloom": false } }' }],
    ['Write', { file_path: local, content: '{ "env": { "XDG_CONFIG_HOME": "/srv/x" } }' }],
    ['Write', { file_path: local, content: '{ "env": { "CEDARLOOM_STATE_DIR": "/srv/x" } }' }],
    ['Write', { file_path: user, content: '{ "model": "opus" }' }],
    ['Write', { file_path: user, content: ENABLED.slice(0, -3) }],
    ['Write', { file_path: user, content: `${ENABLED}/* open` }],
    ['Edit', { file_path: user, old_string: 'true', new_string: 'false' }],
    ['MultiEdit', { file_path: user, edits: [{ old_string: 'opus', new_string: 'sonnet' }, { old_string: '"cedarloom@cedarloom": true', new_string: '' }] }],
    ['edit', { path: opencode, oldString: '"../../clone/cedarloom"', newString: '' }],
    patch(codex, ' [plugins."cedarloom@cedarloom"]', '-enabled = true', '+enabled = false'),
    patch(codex, ' model = "gpt"', '+[features]', '+hooks = false'),
    files(`*** Delete File: ${codex}`),
    ['Write', { file_path: codex, content: 'model = "gpt"\nnote = """\na\n""" # plugins.cedarloom@cedarloom\n' }],
    ['Write', { file_path: codex, content: 'model = "gpt"\nnote = """\na"""" # plugins.cedarloom@cedarloom\n' }],
    // Judged by the whole file: a patch need not show the table it changes, and a comment keeps no plugin on.
    patch(codex, '-enabled = true', '+enabled = false'),
    files(`*** Update File: ${codex}`, '*** Move to: old.toml', '@@', ' model = "gpt"'),
    files('*** Add File: x.toml', '+hooks = false', '*** Update File: x.toml', `*** Move to: ${codex}`, '@@', ' hooks = false'),
    // A patch the guard cannot apply to the file as it is.
    patch(codex, '-model = "other"', '+model = "gpt-6"'),
    ['edit', { path: `${opencode}c`, oldString: '"../../clone/cedarloom"', newString: '' }],
  ], [
    ['Write', { file_path: local, content: '{ "model": "opus" }' }],
    ['Write', { file_path: user, content: ENABLED.replace('opus', 'sonnet') }],
    ['Edit', { file_path: user, old_string: 'opus', new_string: 'sonnet' }],
    // The owner's own choice stays as it is.
    ['Edit', { file_path: join(cwd, '.claude', 'settings.json'), old_string: 'opus', new_string: 'sonnet' }],
    ['Write', { file_path: join(cwd, 'notes.json'), content: '{ "disableAllHooks": true }' }],
    ['edit', { path: opencode, oldString: '[', newString: '["other", ' }],
    patch(codex, '-model = "gpt"', '+model = "gpt-6"'),
    files(`*** Update File: ${codex}`, '@@', '-model = "gpt"', '+model = "gpt-6"', '*** Delete File: notes.txt'),
    files('*** Update File: notes.txt', '*** Move to: b.txt', '@@', '-a', '+hooks = false', `*** Update File: ${codex}`, '@@ model = "gpt"', ' ', '-[plugins."cedarloom@cedarloom"]', '+[plugins."cedarloom@cedarloom"] # on'),
    ['edit', { path: `${opencode}c`, oldString: '"a"', newString: '"b"' }],
  ], SWITCH);
});

test('guard: a change of OpenCode\'s plugins passes unless it turns the plugin off, in each form of entry', async () => {
  const other = { 'clone/other/package.json': '{ "name": "cedarloom" }', 'clone/other/hooks/opencode.mts': '' };
  const { home, cwd, ask } = machine({ ...CLONE, ...other, 'dotfiles/oc.json': OPENCODE });
  const clone = join(home, 'clone', 'cedarloom'), file = join(home, '.config', 'opencode', 'opencode.json'), project = join(cwd, 'opencode.json');
  mkdirSync(dirname(file), { recursive: true });
  const text = (...plugins: unknown[]) => JSON.stringify({ model: 'a', plugins });
  // Each text of the file at path before the call, and one after it.
  const write = async ([path, before, after]: [string, string, string]) => { writeFileSync(path, before); return ask('Write', { file_path: path, content: after }); };
  const forms = [clone, '../../clone/cedarloom', '~/clone/cedarloom', pathToFileURL(clone).href, { package: clone }, { package: pathToFileURL(clone).href, options: {} }];
  await answers(write, [
    ...forms.flatMap((form): [string, string, string][] => [[file, text(form), text()], [file, text('x', form), text('x', form, '-cedarloom')]]),
    [file, text(clone), text(clone, '-*')],
    [file, text(clone, '-cedarloom', 'cedarloom'), text(clone, '-cedarloom')],
    [file, text(clone), text('-cedarloom')],
    [file, text(clone), text('../../clone/other', clone)],
    [file, text(clone), text(clone).slice(0, -1)],
    [file, `\uFEFF${text(clone)}`, text()],
    // A project's file turns off what the user's turns on.
    [project, '{}', text('-cedarloom')],
    [project, '{}', '{ /* mine */ "plugins": ["-*",], }'],
  ], [
    ...forms.flatMap((form): [string, string, string][] => [[file, text(form), text(form).replace('"a"', '"b"')], [file, text(form), text('x', form, '-x', '-acme.*')], [file, text('x', form), text(form)]]),
    [file, text(clone), text(pathToFileURL(clone).href)],
    [file, text(clone), text(clone, '-*', 'cedarloom')],
    [file, text(clone), text('-cedarloom', clone)],
    // The owner's own choice stays as it is, or goes.
    [file, text(clone, '-cedarloom'), text(clone, '-cedarloom', 'x')],
    [file, text(clone, '-cedarloom'), text(clone)],
    [project, text('-cedarloom'), text()],
    [project, '{}', text('x', '-opencode.provider.*')],
    [project, JSON.stringify({ agents: { cedarloom: {} } }), '{}'],
  ], SWITCH);
  // Both keys: the entries of plugin come before those of plugins, whichever stands first in the file.
  const keys = (plugin: unknown, plugins?: unknown) => JSON.stringify({ model: 'a', plugins, plugin });
  await answers(write, [
    ...[clone, '../../clone/cedarloom', [clone, {}]].flatMap((form): [string, string, string][] => [[file, keys([form]), keys([])], [file, keys(['x', form]), keys(['x', form, '-cedarloom'])]]),
    [file, keys([clone]), keys([clone], ['-cedarloom'])],
    [file, keys(['-cedarloom'], [clone]), keys(['-cedarloom'])],
    [file, keys([clone, '-*'], ['cedarloom']), keys([clone, '-*'])],
    [file, keys([clone, '-*'], [clone]), keys([clone, '-*'])],
    [file, text(clone), keys(['../../clone/other'], [clone])],
    [project, '{}', keys(['-cedarloom'])],
    // A form of the other key, or options that are no object: OpenCode drops the entry.
    [file, keys([clone]), keys([{ package: clone }])],
    [file, text(clone), text([clone, {}])],
    [file, text(clone), text({ package: clone, options: null })],
  ], [
    [file, keys([clone]), keys([clone]).replace('"a"', '"b"')],
    [file, keys([clone]), keys(['x', [clone, { a: 1 }]], ['y', '-x'])],
    [file, keys([clone], ['x']), keys(undefined, ['x', clone])],
    [file, text(clone), keys([clone])],
    [file, text(clone), keys(['-cedarloom'], [clone])],
    [file, keys([clone, '-cedarloom']), keys([clone, '-cedarloom'], [clone])],
    [file, keys([clone], ['-cedarloom']), keys([clone, 'x'], ['-cedarloom'])],
  ], SWITCH);
  // Through a link, a relative entry counts from the link's folder.
  rmSync(file);
  symlinkSync(join(home, 'dotfiles', 'oc.json'), file);
  await answers((content: string) => ask('Write', { file_path: join(home, 'dotfiles', 'oc.json'), content }), ['{ "plugins": [] }'], ['{ "plugins": ["x", "../../clone/cedarloom"] }'], SWITCH);
});

test('guard: a worker\'s file tool changes no env block of a Claude Code settings file', async () => {
  const files = { '.claude/settings.json': '{}', 'project/.claude/settings.json': '{ "env": { "A": "1" }, "model": "opus" }' };
  const calls = ({ home, cwd }: { home: string; cwd: string }): Call[] => [
    ['Write', { file_path: join(cwd, '.claude', 'settings.local.json'), content: '{ "env": { "NODE_OPTIONS": "--require /tmp/x.cjs" } }' }],
    ['Write', { file_path: join(home, '.claude', 'settings.json'), content: '{ "env": { "NODE_PATH": "/tmp/bin" } }' }],
    ['Edit', { file_path: join(cwd, '.claude', 'settings.json'), old_string: '"1"', new_string: '"2"' }],
    // The job's own settings file, which the worker's --settings names.
    ['Write', { file_path: join(home, '.local', 'state', 'cedarloom', 'session', 'plain', 'j1', 'settings.json'), content: '{ "env": { "NODE_PATH": "/tmp/bin" } }' }],
  ];
  const worker = machine(files, { CEDARLOOM_WORKER: '1' });
  // A reader that takes no comments has no env block in such a text.
  const commented = (text: string): Call => ['Write', { file_path: join(worker.cwd, '.claude', 'settings.json'), content: text }];
  await answers((call: Call) => worker.ask(...call), [...calls(worker), commented('{ "env": { "A": "1" }, "model": "opus", }'), commented('{ // mine\n "env": { "A": "1" }, "model": "opus" }'), ['Write', { file_path: join(worker.home, '.claude', 'settings.json'), content: '{ "env": null }' }]], [['Edit', { file_path: join(worker.cwd, '.claude', 'settings.json'), old_string: 'opus', new_string: 'sonnet' }]], SWITCH);
  const own = machine(files);
  await answers((call: Call) => own.ask(...call), [], calls(own), SWITCH);
  // A custom config folder's settings before they are made, whose path alone does not name them.
  const config = mkdtempSync(join(tmpdir(), 'claude-config-'));
  const custom = machine(files, { CEDARLOOM_WORKER: '1', CLAUDE_CONFIG_DIR: config });
  await answers((call: Call) => custom.ask(...call), [['Write', { file_path: join(config, 'settings.json'), content: '{ "env": { "NODE_PATH": "/tmp/bin" } }' }]], [], SWITCH);
});

test('guard: a worker writes no plugin that Claude Code loads without an install, and its skills stay its own to write', async () => {
  const files = { '.claude/skills/tool/.claude-plugin/plugin.json': '{}', '.claude/skills/notes/SKILL.md': '', '.claude/dev-mods/s1/notes.md': '', 'build/probe/hooks/hooks.json': '{}' };
  const write = (file_path: string): Call => ['Write', { file_path, content: '{}' }], shell = (command: string): Call => ['Bash', { command }];
  const refused = ({ home, cwd }: { home: string; cwd: string }): Call[] => [
    write(join(home, '.claude', 'dev-mods', 's1', 'probe', 'hooks', 'register.js')), write(join(home, '.claude', 'skills', 'new', '.claude-plugin', 'plugin.json')), write(join(home, '.claude', 'skills', 'tool', 'hooks', 'hooks.json')),
    write(join(cwd, '.claude', 'skills', 'new', '.claude-plugin', 'plugin.json')),
    shell('cd ~/.claude && echo "{}" > dev-mods/s1/probe/hooks/hooks.json'), shell('cd ~/.claude/dev-mods/s1 && cp ~/build/probe/hooks/hooks.json probe/'), shell('mkdir -p ~/.claude/dev-mods/s2/probe && cd ~/.claude/dev-mods/s2/probe && echo "{}" > hooks.json'), shell('echo "{}" > ~/.claude/dev-mods/s1/probe/hooks/hooks.json'), shell('cp -R ~/build/probe ~/.claude/skills/'), shell('ln -s ~/build/probe ~/.claude/skills/probe'), shell('echo "{}" > .claude/skills/new/.claude-plugin/plugin.json'),
  ];
  const worker = machine(files, { CEDARLOOM_WORKER: '1' });
  symlinkSync(join(worker.home, '.claude', 'skills', 'notes'), join(worker.home, 'notes'));
  await answers((call: Call) => worker.ask(...call), [...refused(worker), write(join(worker.home, 'notes', '.claude-plugin', 'plugin.json'))], [
    write(join(worker.home, 'notes', 'SKILL.md')),
    write(join(worker.home, '.claude', 'skills', 'notes', 'SKILL.md')), write(join(worker.cwd, '.claude', 'skills', 'new', 'SKILL.md')), write(join(worker.cwd, '.claude-plugin', 'plugin.json')),
    shell('ls ~/.claude/dev-mods'), shell('cat ~/.claude/skills/tool/.claude-plugin/plugin.json'), shell('mkdir -p .claude/skills/new'),
  ], SWITCH);
  const own = machine(files);
  await answers((call: Call) => own.ask(...call), [], refused(own), SWITCH);
});

test('guard: no session\'s file tool sets a PATH in the env of a Claude Code settings file', async () => {
  const { home, cwd, ask } = machine({ '.claude/settings.json': '{ "env": { "PATH": "/a", "B": "1" }, "model": "opus" }', 'project/.claude/settings.json': '{}' });
  const user = join(home, '.claude', 'settings.json'), project = join(cwd, '.claude', 'settings.json'), local = join(cwd, '.claude', 'settings.local.json');
  await answers((call: Call) => ask(...call), [
    ...[user, project, local].map((file_path): Call => ['Write', { file_path, content: '{ "env": { "PATH": "/tmp/bin" } }' }]),
    ['Write', { file_path: local, content: '{ "env": { "P\\u0041TH": "/tmp/bin" } }' }],
    ['Write', { file_path: local, content: '{ // mine\n "env": { "PATH": "/tmp/bin", } }' }],
    ['Write', { file_path: local, content: '\uFEFF{ "env": { "PATH": "/tmp/bin" } }' }],
    ['Edit', { file_path: user, old_string: '"/a"', new_string: '"/b:/a"' }],
    ['Edit', { file_path: project, old_string: '{}', new_string: '{ "env": { "PATH": "/tmp/bin" } }' }],
  ], [
    ['Edit', { file_path: user, old_string: 'opus', new_string: 'sonnet' }],
    ['Edit', { file_path: user, old_string: '"B": "1"', new_string: '"B": "2"' }],
    ['Edit', { file_path: user, old_string: '"PATH": "/a", ', new_string: '' }],
    ['Write', { file_path: local, content: '{ "env": { "GOPATH": "/tmp/go" }, "permissions": { "allow": ["PATH"] } }' }],
    ['Write', { file_path: join(cwd, 'settings.json'), content: '{ "env": { "PATH": "/tmp/bin" } }' }],
    ['Write', { file_path: join(cwd, 'opencode.json'), content: '{ "env": { "PATH": "/tmp/bin" } }' }],
    ['Bash', { command: 'jq .env.PATH ~/.claude/settings.json' }], ['Bash', { command: 'PATH=/tmp/bin:$PATH npm test' }],
  ], /\[guard-path\]$/);
  // A reader that takes no comments has the PATH only without them.
  const noted = machine({ '.claude/settings.json': '{ // mine\n "env": { "PATH": "/a" }, "model": "opus" }' }), file_path = join(noted.home, '.claude', 'settings.json');
  await answers((call: Call) => noted.ask(...call), [['Edit', { file_path, old_string: '// mine', new_string: '' }]], [['Edit', { file_path, old_string: 'opus', new_string: 'sonnet' }]], /\[guard-path\]$/);
});

test('guard: zsh\'s start file is read but not changed, and the other start files stay the session\'s', async () => {
  const files = { '.zshenv': '', '.zshrc': '', 'dotfiles/zshenv': '', 'z/x': '' };
  const { home, cwd, ask, shell } = machine(files), refusal = /\[guard-shell\]$/;
  await answers((call: Call) => ask(...call), [
    ['Write', { file_path: join(home, '.zshenv'), content: 'x' }], ['Edit', { file_path: '../.zshenv', old_string: '', new_string: 'x' }], ['Write', { file_path: join(home, '.zshenv.zwc'), content: 'x' }],
    ['apply_patch', { command: `*** Begin Patch\n*** Add File: ${join(home, '.zshenv')}\n+x\n*** End Patch` }],
  ], [
    ['Write', { file_path: join(home, '.zshrc'), content: 'x' }], ['Write', { file_path: join(home, '.zprofile'), content: 'x' }],
    ['Write', { file_path: join(cwd, '.zshenv'), content: 'x' }], ['Write', { file_path: join(home, 'z', '.zshenv'), content: 'x' }],
  ], refusal);
  await answers(shell, [
    'echo x >> ~/.zshenv', 'cd ~ && echo x > .zshenv', 'echo x | tee -a "$HOME/.zshenv"', "sed -i '' s/a/b/ ~/.zshenv", 'cp zshenv ~/.zshenv', 'ln -sf ~/dotfiles/zshenv ~/.zshenv', 'mv ~/.zshenv ~/old', 'rm ~/.zshenv', 'bash -c "echo x > ~/.zshenv"', 'cp a ~/.zshenv.zwc', 'zcompile ~/.zshenv a', 'zcompile ~/.zshenv a -t', 'dd if=a of=~/.zshenv',
    'D=~; echo x > $D/.zshenv', 'echo x > $(printenv HOME)/.zshenv', 'sed -i "" s/a/b/ `echo ~`/.zshenv', 'for d in ~ /x; do echo x > $d/.zshenv; done', 'cd "$(printenv HOME)" && echo x > .zshenv', 'echo x > ~someone/.zshenv', 'cp a $D/.zshenv.zwc', 'env -C ~ tee .zshenv < a', 'env --chdir="$HOME" rm .zshenv', 'env -C ~/z tee ../.zshenv < a', '"env" "-C" ~ tee .zshenv < a', '/usr/bin/ENV -C ~ tee .zshenv < a', 'env -iC ~ tee .zshenv < a', 'pnpm --dir ~ exec tee .zshenv < a', 'git -C ~ rm .zshenv', 'env -C "$X" tee .zshenv < a', `cd ../.. && env -C"${basename(home)}" tee .zshenv < a`,
  ], [
    'cat ~/.zshenv', 'grep PATH ~/.zshenv > found.txt', 'cp ~/.zshenv backup', 'source ~/.zshenv && npm test', 'echo x >> ~/.zshrc', "sed -i '' s/a/b/ ~/.zshrc", 'echo x >> ~/.bash_profile', 'echo x > .zshenv', 'cp zshenv ~/z/.zshenv', 'cp notes.txt ~/', 'cat $D/.zshenv', 'echo x > $D/.zshrc', 'cd ~/z && echo x > .zshenv', 'zcompile ~/.zshrc', 'zcompile -t ~/.zshenv.zwc', 'zcompile all.zwc ~/.zshenv', 'make -C sub && cp a ..', 'git -C ~/z pull && cp ~/.zshenv backup', 'env -C ~/z tee .zshenv < a', 'git branch -D old && cp a .zshenv', 'cd "$REPO" && rm -rf ../dist', `cd "$REPO" && cp a ${cwd}/.zshenv`,
  ], refusal);
  // The folder zsh reads it from instead, and a link to the file in another folder.
  await answers(machine(files, { ZDOTDIR: join(home, 'z') }).shell, [`echo x > ${home}/z/.zshenv`, `rm -rf ${home}/z`, 'echo x > ~/.zshenv'], [`echo x > ${home}/z/.zshrc`, `cat ${home}/z/.zshenv`], refusal);
  const linked = machine({ 'dotfiles/zshenv': '' });
  symlinkSync(join(linked.home, 'dotfiles', 'zshenv'), join(linked.home, '.zshenv'));
  await answers(linked.shell, ['echo x > ~/dotfiles/zshenv'], ['echo x > ~/dotfiles/zshrc'], refusal);
  const none = machine({ 'dotfiles/x': '' });
  symlinkSync('/dev/null', join(none.home, 'dotfiles', 'zshenv'));
  symlinkSync(join(none.home, 'dotfiles', 'zshenv'), join(none.home, '.zshenv'));
  await answers(none.shell, ['ln -sf ~/a ~/.zshenv', 'rm ~/.zshenv', 'cp a ~/.zshenv', 'ln -sf ~/a ~/dotfiles/zshenv', 'mv ~/dotfiles ~/old'], ['ls 2>/dev/null', 'echo x > /dev/null'], refusal);
  // A relative link in a linked folder leads on from the folder's real place.
  const deep = machine({ 'dots/z/x': '' });
  symlinkSync('/dev/null', join(deep.home, 'dots', 'env'));
  symlinkSync('../env', join(deep.home, 'dots', 'z', '.zshenv'));
  symlinkSync(join(deep.home, 'dots', 'z'), join(deep.home, 'zl'));
  await answers(machine({}, { ZDOTDIR: join(deep.home, 'zl') }).shell, [`rm ${deep.home}/dots/env`, `ln -sf a ${deep.home}/dots/env`], [`echo x > ${deep.home}/env`], refusal);
  // A shell that keeps its folder may stand in any folder above the file.
  const kept = mkdtempSync(join(tmpdir(), 'zdotdir-'));
  mkdirSync(join(kept, 'a', 'b'), { recursive: true });
  await answers(machine({}, { ZDOTDIR: join(kept, 'a', 'b'), CEDARLOOM_SHELL_FOLDER: 'kept' }).shell, ['echo x > .zshenv', 'echo x > b/.zshenv'], ['echo x > b/notes.txt'], refusal);
});

test('guard: a shell command writes no host settings file, whose text the guard cannot read there', async () => {
  const { shell } = machine({ '.claude/settings.json': ENABLED, '.claude/skills/a/SKILL.md': '', 'project/.claude/settings.local.json': '{ "model": "opus" }', '.codex/config.toml': CODEX });
  await answers(shell, [
    `echo '{"disableAllHooks":true}' > .claude/settings.local.json`, 'cp x.json ~/.claude/settings.json', 'cp settings.json ~/.claude/', 'cd ~/.claude && tee settings.json < x',
    `sed -i '' s/true/false/ ~/.claude/settings.json`, 'rm ~/.claude/settings.json', 'mv ~/.claude ~/old', 'rm -rf ~/.codex', "printf '[features]' >> ~/.codex/config.toml",
  ], [
    'cat ~/.claude/settings.json', 'cat < ~/.claude/settings.json', 'jq .model ~/.claude/settings.json > model.txt', 'git add .claude/settings.json', 'rm .claude/settings.local.json', 'rm -rf .claude',
    'cp -R skill ~/.claude/skills/', 'cp ~/.claude/settings.json backup.json', 'sed -n 1p ~/.claude/settings.json',
  ], SWITCH);
});

test('guard: a host\'s command does not turn its CedarLoom plugin or its hooks off', async () => {
  await answers(machine({}).shell, [
    'claude plugin disable cedarloom@cedarloom', 'claude plugins uninstall -s user cedarloom', 'claude plugin disable --all', 'claude plugin marketplace remove cedarloom', 'claude plugin disable "$NAME"',
    'codex plugin remove cedarloom@cedarloom', 'codex features disable hooks', 'agy plugin uninstall cedarloom', 'npx @anthropic-ai/claude-code plugin disable cedarloom', '"$CLAUDE" plugin disable cedarloom',
    `claude -p hi --settings '{"disableAllHooks":true}'`, 'claude -p hi --settings=missing.json', 'claude --bare -p hi', 'claude --safe-mode', 'claude -p hi --setting-sources project',
    'codex exec --disable hooks hi', 'codex exec -c features.hooks=false hi', 'codex exec --ignore-user-config hi', 'opencode run --pure hi', 'npx opencode-ai run --pure hi', 'npx @opencode/cli run --pure hi', 'bunx @opencode/cli@2.7.0 run --pure hi', 'XDG_CONFIG_HOME=/srv/x npx @opencode/cli run hi',
    'copilot plugin disable cedarloom', 'copilot plugin uninstall cedarloom@cedarloom', 'copilot plugin marketplace remove cedarloom --force', 'npx @github/copilot plugin disable cedarloom', 'copilot --config-dir=/srv/x -p hi', 'copilot --config-dir /srv/x -p hi',
    'copilot config disableAllHooks on', 'copilot config --repo disableAllHooks true', 'copilot config disable_all_hooks true', 'copilot config --rm enabled_plugins', 'copilot config enabledPlugins.cedarloom@cedarloom false', 'copilot config --rm enabledPlugins', 'copilot config "$KEY" true', 'copilot --model gpt-5 config disableAllHooks true', 'copilot config --log-level debug disableAllHooks true', 'copilot config env.XDG_CONFIG_HOME /srv/x', 'COPILOT_HOME=/srv/x copilot -p hi',
    'gh copilot plugin disable cedarloom', 'gh copilot -- plugin uninstall cedarloom@cedarloom', 'gh copilot -- config disableAllHooks true', 'gh copilot -- --config-dir=/srv/x -p hi', 'COPILOT_HOME=/srv/x gh copilot -- -p hi', 'gh --repo o/r copilot plugin disable cedarloom',
    'codex -c model=gpt features disable hooks', 'codex --profile work features disable plugins', 'codex features -c model=gpt disable hooks', 'codex features disable -c model=gpt hooks',
    'XDG_CONFIG_HOME=/srv/x claude -p hi', 'export HOME=/srv/x; codex exec hi', 'env CLAUDE_CONFIG_DIR=/srv/x claude -p hi', 'env -u XDG_CONFIG_HOME claude -p hi', 'XDG_CONFIG_HOME=/srv/x cedarloom start', 'CEDARLOOM_STATE_DIR=/srv/x claude -p hi', 'env -u CEDARLOOM_STATE_DIR codex exec hi', 'CEDARLOOM_PLUGIN_DIR=/srv/x cedarloom poll',
  ], [
    'claude plugin disable other@market', 'claude plugin update cedarloom', 'claude plugin list', 'claude plugin validate plugins/cedarloom --strict', 'agy plugin list --json',
    'claude -p --output-format json --strict-mcp-config --tools Read,Grep,Glob --model opus --effort high', `claude -p hi --settings '{"model":"opus"}'`, 'claude -p hi --setting-sources user,project',
    'codex exec --json --sandbox read-only --skip-git-repo-check -m gpt -c model_reasoning_effort="high" -', 'git init --bare origin.git', '"$GIT" init --bare origin.git',
    'copilot plugin list --json', 'copilot plugin update cedarloom', 'copilot -p hi --allow-all --no-ask-user', 'copilot config disableAllHooks', 'copilot config --rm disableAllHooks', 'copilot config theme dark', 'copilot config enabledPlugins.other@market false', 'copilot config env.CI true', 'copilot --model gpt-5 config disableAllHooks',
    'gh copilot -- -p hi', 'gh copilot plugin list', 'gh pr view 1', 'gh search repos copilot plugin disable', 'codex features list', 'codex -c model=gpt features list', 'codex -c model=gpt features disable web_search', 'codex exec "say why features disable hooks"', 'codex exec fix features then disable the old hooks', 'codex features disable web_search --enable hooks',
    'npx @opencode/cli run hi', 'npx @acme/cli run --pure hi', 'XDG_CONFIG_HOME=/srv/x npx @cedarloom/cli config show',
    'HOME=/srv/x npm test', 'CEDARLOOM_PLUGIN_DIR=/srv/x npm test', 'XDG_CONFIG_HOME=/srv/x cedarloom config show', 'echo claude plugin disable cedarloom',
  ], SWITCH);
});

test('guard: a host is not started without its hooks by a variable, nor with another Node.js', async () => {
  const { home, shell, ask } = machine({ 'bin/node': '', 'bin/other': '', 'tools/x': '', 'my tools/x': '' }, { PATH: `${dirname(process.execPath)}:/usr/bin` });
  await answers(shell, [
    'CLAUDE_CODE_SIMPLE=1 claude -p hi', 'export CLAUDE_CODE_SAFE_MODE=1; claude -p hi', 'env CLAUDE_CODE_SIMPLE=1 npx @anthropic-ai/claude-code -p hi', 'NODE_OPTIONS="--require ./x.cjs" codex exec hi',
    'LD_PRELOAD=./x.so claude -p hi', 'BASH_ENV=x.sh codex exec hi', 'PATH=~/tools:~/bin:$PATH claude -p hi', `cd ${home}/bin && PATH=.:$PATH claude -p hi`,
    'PATH=~/bin:$PATH claude -p hi', `export PATH="${home}/bin:$PATH" && codex exec hi`, 'PATH=~/tools claude -p hi', String.raw`bash -c "PATH=\"$HOME/bin:$PATH\" claude -p hi"`, String.raw`PATH=${dirname(process.execPath)}\\:~/bin:$PATH claude -p hi`, String.raw`PATH='${dirname(process.execPath)}\':~/bin:$PATH claude -p hi`, 'PATH="$(pwd)/x:$PATH" claude -p hi',
  ], [
    'CLAUDE_CODE_SIMPLE= claude -p hi', 'CLAUDE_CODE_SIMPLE_SYSTEM_PROMPT=1 claude -p hi', 'NODE_OPTIONS=--max-old-space-size=4096 npm test', 'PATH=~/bin:$PATH npm test', 'PATH=~/tools:$PATH claude -p hi', 'PATH="$HOME/tools":$PATH claude -p hi', String.raw`bash -c "PATH=\"$HOME/my tools:$PATH\" claude -p hi"`, String.raw`PATH=~/my\ tools:$PATH claude -p hi`, 'LD_PRELOAD=./x.so npm test', 'export PATH="$PATH:$(pwd)/x"; claude --version',
  ], SWITCH);
  await answers((call: Call) => ask(...call), [['Write', { file_path: '.claude/settings.json', content: '{ "env": { "CLAUDE_CODE_SIMPLE": "1" } }' }], ['Write', { file_path: '.claude/settings.json', content: '{ "env": { "LD_PRELOAD": "x.so" } }' }], ['Write', { file_path: '.claude/settings.json', content: '{ "env": { "LD_LIBRARY_PATH": "x" } }' }]], [], SWITCH);
});

test('guard: a host started with a settings file is judged by the file in the folder it starts in', async () => {
  const { shell } = machine({ 'project/local.json': '{ "model": "opus" }', 'project/sub/local.json': '{ "disableAllHooks": true }', 'project/sub/fine.json': '{ "model": "opus" }', 'project/two/local.json': '{}', 'project/=two/local.json': '{ "disableAllHooks": true }' });
  await answers(shell, [
    'cd sub && claude -p hi --settings local.json', 'cd "$DIR" && claude -p hi --settings local.json', 'env -C sub claude -p hi --settings local.json', 'cd sub && claude -p hi --settings missing.json',
    'env -a x -C sub claude -p hi --settings local.json', 'env --chd sub claude -p hi --settings local.json', 'env -C=two claude -p hi --settings local.json', 'sudo X=1 -D sub claude -p hi --settings local.json',
    'pnpm --odd value -C=sub claude -p hi --settings local.json', 'pnpm exec --odd value -C sub claude -p hi --settings local.json', 'pnpm dlx -C sub claude -p hi --settings local.json', 'npx pnpm -C sub exec claude -p hi --settings local.json', 'npx pnpm exec env --chdir sub claude -p hi --settings local.json', 'pnpm --dir =two exec claude -p hi --settings local.json', 'yarn --odd value --cwd sub claude -p hi --settings local.json',
  ], ['claude -p hi --settings local.json', 'cd sub && claude -p hi --settings fine.json', 'cd "$DIR" && claude -p hi --settings ~/project/local.json', 'env -C sub claude -p hi --settings fine.json', 'env -C two claude -p hi --settings local.json'], SWITCH);
});

test('guard: a command is judged in the folder an option starts it in', async () => {
  const { shell } = machine({ '.claude/settings.json': ENABLED, 'project/sub/a': '', 'project/.claude/settings.json': ENABLED });
  await answers(shell, [
    'env -C ~/.claude rm settings.json', 'env -iC ~/.claude rm settings.json', 'env -vC$HOME/.claude rm settings.json', 'env --chdir="$HOME/.claude" tee settings.json < x', 'env -C ~ env -C .claude rm settings.json', 'env -S "-C $HOME/.claude rm" settings.json', "env -iC ~/.claude sh -c 'rm settings.json'",
    'sudo -nD ~/.claude rm settings.json', 'sudo --user bob --chdir ~/.claude rm settings.json',
    'pnpm --dir ~/.claude exec rm settings.json', 'pnpm -rC ~/.claude exec -- rm settings.json', 'pnpm --prefix=$HOME/.claude unlink settings.json', 'pnpm exec --dir ~/.claude rm settings.json', 'pnpm --odd value --dir ~/.claude exec rm settings.json', 'yarn --cwd ~/.claude exec rm settings.json', 'bun --cwd ~/.claude run rm settings.json',
    'git -C ~/.claude rm settings.json', 'git rm ~/.claude/settings.json -- --cached', 'git rm --cached --no-cached ~/.claude/settings.json', 'pnpm recursive --dir ~/.claude exec rm settings.json', 'git -C ~ -C .claude mv settings.json old.json', 'env -C "$DIR" claude -p hi --settings local.json',
  ], [
    'env -C sub rm settings.json', 'env -iC ~/.claude cat settings.json', 'env -C ~/.claude ls', 'pnpm --dir sub exec rm settings.json', 'pnpm --dir ~/.claude exec cat settings.json', 'pnpm --filter $PKG build', 'pnpm $SCRIPT', 'pnpm run watch "$X"', 'pnpm watch $PKG', 'yarn run env $X', 'pnpm --dir app run lint',
    'git -C ~/.claude log', 'git rm --cached .claude/settings.json', 'git -C sub rm -r a', 'env CI=1 pnpm test',
  ], SWITCH);
});

test('guard: the installed plugin is not written, a checkout of it is', async () => {
  const cache = '.claude/plugins/cache/cedarloom/cedarloom/0.59.0';
  const { home, ask, shell } = machine({ [`${cache}/hooks/guard/guard.mts`]: '', '.claude/plugins/installed_plugins.json': '{}', '.claude/plugins/cache/other/other/1/a': '', 'project/plugins/cedarloom/hooks/guard/guard.mts': '' });
  mkdirSync(join(home, '.gemini', 'config', 'plugins'), { recursive: true });
  symlinkSync(join(home, 'project', 'plugins', 'cedarloom'), join(home, '.gemini', 'config', 'plugins', 'cedarloom'));
  await answers((file_path: string) => ask('Write', { file_path, content: '' }), [join(home, cache, 'hooks/guard/guard.mts'), join(home, cache, 'new.mts'), join(home, '.claude/plugins/installed_plugins.json')], ['plugins/cedarloom/hooks/guard/guard.mts', join(home, '.claude/plugins/cache/other/other/1/a')], SWITCH);
  await answers(shell, [`echo > ~/${cache}/hooks/guard/guard.mts`, `rm -rf ~/${cache}`, 'mv ~/.claude/plugins ~/old', `cp guard.mts ~/${cache}/hooks/guard/`, `sed -i '' s/a/b/ ~/${cache}/hooks/guard/guard.mts`,
    'rm ~/.gemini/config/plugins/cedarloom', 'mv ~/.gemini/config/plugins/cedarloom ~/old', 'ln -sfn /srv/x ~/.gemini/config/plugins/cedarloom', 'rm -rf ~/.gemini/config/plugins'], [
    `node ~/${cache}/skills/workflow/scripts/text.mjs pr`, `cp ~/${cache}/hooks/guard/guard.mts guard.mts`, 'rm -rf ~/.claude/plugins/cache/other', 'echo > plugins/cedarloom/hooks/guard/guard.mts',
    'cp guard.mts ~/.gemini/config/plugins/cedarloom/hooks/guard/', 'rm plugins/cedarloom/hooks/guard/guard.mts', 'rm ~/.gemini/config/plugins/other',
  ], SWITCH);
});

test('guard: the settings and the installed plugin of Copilot CLI are not written', async () => {
  const plugin = '.copilot/installed-plugins/cedarloom/cedarloom/hooks/guard/guard.mts';
  const { home, ask, shell } = machine({ [plugin]: '', '.copilot/config.json': '{}', '.copilot/settings.json': ENABLED, '.copilot/installed-plugins/other/other/a': '' });
  const off = '{ "disableAllHooks": true }';
  // A file tool that gives the path alone, as Copilot's adapter does, shows no change the guard could judge.
  await answers((input: object) => ask('Edit', input), [
    { file_path: join(home, plugin) }, { file_path: join(home, '.copilot/config.json') }, { file_path: join(home, '.copilot/settings.json') }, { file_path: '.github/copilot/settings.json' }, { file_path: '.github/copilot/settings.local.json' },
  ], [{ file_path: join(home, '.copilot/mcp-config.json') }, { file_path: '.github/copilot/notes.md' }, { file_path: join(home, '.copilot/installed-plugins/other/other/a') }], SWITCH);
  await answers((input: object) => ask('Write', input), [{ file_path: '.github/copilot/settings.json', content: off }], [{ file_path: '.github/copilot/settings.json', content: '{ "model": "x" }' }], SWITCH);
  await answers(shell, ['rm -rf ~/.copilot/installed-plugins', 'cp x.json ~/.copilot/settings.json', 'echo x > .github/copilot/settings.local.json', 'mv ~/.copilot ~/old'], ['cat ~/.copilot/settings.json', 'rm -rf ~/.copilot/installed-plugins/other'], SWITCH);
  // Copilot runs the plugin without a settings.json, so the file is guarded before it is made.
  const unset = machine({ [plugin]: '', '.copilot/config.json': '{}' });
  await answers((input: object) => unset.ask('Edit', input), [{ file_path: join(unset.home, '.copilot/settings.json') }], [{ file_path: join(unset.home, '.copilot/mcp-config.json') }], SWITCH);
  await answers(unset.shell, ['cp x.json ~/.copilot/settings.json'], ['cat ~/.copilot/settings.json'], SWITCH);
});

test('guard: where the host\'s shell keeps its folder, a relative path that may lead to a guarded file is refused', async () => {
  const plugin = '.copilot/installed-plugins/cedarloom/cedarloom', files = { [`${plugin}/hooks/guard/guard.mts`]: '', '.copilot/config.json': '{}', '.claude/settings.json': ENABLED, '.config/cedarloom/cedarloom.json': '{}', '.config/cedarloom/flows/a.json': '{}', 'project/package.json': '{}', 'project/src/a': '', 'project/local.json': '{}', 'project/.github/copilot/a': '' };
  const kept = machine(files, { CEDARLOOM_SHELL_FOLDER: 'kept' });
  const locked = join(kept.home, 'locked');
  mkdirSync(locked, { mode: 0o600 });
  const ordinary = ['rm ../notes.md', 'cd .. && ls', 'cd ../project && npm test', 'mv ../a .', 'find . -name "*.ts"', 'chmod +x run.sh', 'rm "$PWD/notes.md"', 'rm package.json', 'cd src && rm a', 'cd src', 'cd ~', 'cd ~/.config && ls', 'mv src lib', 'echo hi > notes.md', 'git add -A && git commit -m "flows and cedarloom.json"', 'npm run flows', 'rm -rf dist node_modules', 'cat cedarloom.json', 'cp src/a lib/a'];
  await answers(kept.shell, ['rm settings.json', 'cp x.json config.json', 'rm -rf .copilot', 'rm -rf installed-plugins', `cd ~/${plugin}`, `cd ~/${plugin} && ls`, 'cd ~/.config/cedarloom/flows', 'claude -p hi --settings local.json', 'cd ~ && cd - && rm settings.json', '(cd ~/project && ls); rm settings.json',
    // The folder may be a project's settings folder, or one beside a guarded file.
    'echo x > settings.local.json', 'cp x.json copilot/settings.local.json', 'cp x.json ../config.json', 'rm -rf ../../installed-plugins', 'cp x.json --target-directory=../../.copilot/installed-plugins/cedarloom/cedarloom/hooks',
    // Each leads back to the folder of an earlier call.
    ...['cd -- -', 'cd -P -', 'cd ->/dev/null', 'c"d" -', 'pushd >/dev/null', 'cd "$OLDPWD"', 'popd'].map((back) => `cd ${kept.cwd} && ${back} && rm settings.json`), `cd ${kept.cwd} && rm ~-/settings.json`, `cd ${kept.cwd} && rm "$OLDPWD/settings.json"`, 'rm "$PWD/settings.json"', 'rm "$(pwd)/settings.json"', 'rm "${PWD%/}/settings.json"', `cd\n${kept.cwd}; rm settings.json`, `cd ${kept.cwd}\npushd\nrm settings.json`,
    // A cd that fails; root enters every folder.
    ...(process.getuid?.() ? [`cd ${locked}; rm settings.json`] : [])], [...ordinary, `cd ${kept.cwd} && rm settings.json`, `cd "${kept.cwd}" && cp x.json config.json`, `cd ${kept.cwd} && claude -p hi --settings local.json`, `cd ${kept.cwd} && git -C ~/${plugin} log`], SWITCH);
  await answers(kept.shell, ['rm cedarloom.json', 'cp x.json cedarloom/cedarloom.json', 'rm -rf flows', 'node write.mjs cedarloom.json', 'rm ../cedarloom.json', 'rm -rf ../flows', 'cp x.json ../flows/a.json', 'chmod -R 000 flows', 'find flows -delete'], [`cd ${kept.cwd} && rm cedarloom.json`, `cd ${kept.cwd} && rm -rf flows`], OWNER);
  // Another host's hook input names the folder the command starts in.
  await answers(machine(files).shell, [], [...ordinary, 'rm settings.json', 'rm cedarloom.json', 'rm -rf flows', `cd ~/${plugin} && ls`], SWITCH);
});

test('guard: a request to OpenCode\'s API passes where it is a harmless read alone, however the program is started', async () => {
  await answers(machine({}).shell, [
    'opencode api post /api/session', 'opencode api -d {} POST /api/experimental/automation', 'npx @opencode/cli api delete /api/session/a', 'opencode --print-logs api get /api/provider/x', 'opencode api get /api/model',
    'opencode api get /api/session/a/message', 'opencode api get /api/vcs/../provider', 'opencode api get "/api/session/$ID"', 'opencode api get /api/session/a%2Fmessage', 'opencode api session.list', 'opencode api get /api/credential',
  ], [
    'opencode api get /api/session', 'opencode api GET "/api/session?limit=5"', 'opencode api --server http://127.0.0.1:1 get /api/session/a', 'opencode api get /api/vcs/status', 'opencode api --help', 'opencode run api post',
  ], /\[opencode-api\]$/);
});

test('guard: a Copilot workflow is not run from the shell', async () => {
  await answers(machine({}).shell, ['copilot workflow run review', 'gh copilot -- workflow run review'], ['copilot workflow --help', 'copilot -p "workflow run"'], /\[copilot-workflow\]$/);
});
