import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { testFolder } from '../../../packages/shared/test/temp.mts';

const SCRIPT = fileURLToPath(new URL('../skills/setup/scripts/advice.mts', import.meta.url));

// A home with empty configs of Claude Code, Codex and CedarLoom; advice runs the script there and returns its lines.
function machine() {
  const home = testFolder('advice-');
  mkdirSync(join(home, 'claude', 'plugins'), { recursive: true });
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: join(home, 'none'), HOME: home, CLAUDE_CONFIG_DIR: join(home, 'claude'), CODEX_HOME: join(home, 'codex'), XDG_CONFIG_HOME: join(home, 'config'), XDG_STATE_HOME: join(home, 'state') };
  delete env['CLAUDE_CODE_PLUGIN_CACHE_DIR'];
  const advice = (extra: NodeJS.ProcessEnv = {}) => {
    const out = spawnSync(process.execPath, [SCRIPT], { cwd: home, env: { ...env, ...extra }, encoding: 'utf8' });
    assert.equal(out.status, 0, out.stderr);
    return out.stdout.split('\n').filter(Boolean);
  };
  return { home, advice };
}

// The NODE_OPTIONS under which the Directory answers each path of files with its text, and any other request with a 404.
function directory(home: string, files: Record<string, string>) {
  const stub = join(home, 'directory-stub.mjs');
  writeFileSync(stub, `const files = ${JSON.stringify(files)};
globalThis.fetch = async (url) => {
  const text = files[String(url).replace('https://cedarloom.github.io/directory/data/v1/', '')];
  return new Response(text ?? '', { status: text === undefined ? 404 : 200 });
};\n`);
  return { NODE_OPTIONS: `${process.env['NODE_OPTIONS'] ?? ''} --import=${stub}` };
}

test('setup advice: a plugin its marketplace no longer lists, and a skill and a subagent unused for 30 days', () => {
  const { home, advice } = machine();
  const claude = join(home, 'claude');
  const market = join(home, 'market');
  mkdirSync(join(market, '.claude-plugin'), { recursive: true });
  writeFileSync(join(market, '.claude-plugin', 'marketplace.json'), JSON.stringify({ name: 'hub', plugins: [{ name: 'helper' }] }));
  writeFileSync(join(claude, 'plugins', 'known_marketplaces.json'), JSON.stringify({ hub: { installLocation: market } }));
  // An enabled plugin whose manifest lists an agent outside its agents folder.
  const helper = join(home, 'helper');
  mkdirSync(join(helper, '.claude-plugin'), { recursive: true });
  mkdirSync(join(helper, 'claude-code', 'agents'), { recursive: true });
  writeFileSync(join(helper, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'helper', agents: ['./claude-code/agents/scout.md'] }));
  writeFileSync(join(helper, 'claude-code', 'agents', 'scout.md'), '---\nname: scout\n---\n');
  const longAgo = new Date(Date.now() - 40 * 86_400_000);
  utimesSync(join(helper, 'claude-code', 'agents', 'scout.md'), longAgo, longAgo);
  writeFileSync(join(claude, 'settings.json'), JSON.stringify({ enabledPlugins: { 'helper@hub': true } }));
  writeFileSync(join(claude, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: {
    'old-helper@hub': [{ scope: 'user', installPath: join(home, 'none'), version: '0.3.0' }],
    'helper@hub': [null, { scope: 'user', installPath: helper, version: '1.0.0' }],
  } }));
  const skill = (name: string, days: number) => {
    mkdirSync(join(claude, 'skills', name), { recursive: true });
    writeFileSync(join(claude, 'skills', name, 'SKILL.md'), `---\nname: ${name}\n---\n`);
    const at = new Date(Date.now() - days * 86_400_000);
    utimesSync(join(claude, 'skills', name, 'SKILL.md'), at, at);
  };
  skill('dusty', 40);
  skill('daily', 40);
  skill('fresh', 2);
  mkdirSync(join(claude, 'projects', 'p'), { recursive: true });
  const use = { type: 'assistant', timestamp: new Date().toISOString(), message: { content: [{ type: 'tool_use', id: 't1', name: 'Skill', input: { skill: 'daily' } }] } };
  writeFileSync(join(claude, 'projects', 'p', 's.jsonl'), `${JSON.stringify(use)}\n`);

  // Each finding up to its name.
  const found = advice(directory(home, {})).map((l) => /^(note [^:]+: \S+) /.exec(l)?.[1] ?? l);
  assert.deepEqual(found.sort(), [
    'note no lock entry: daily', 'note no lock entry: dusty', 'note no lock entry: fresh',
    'note stale plugin record: old-helper@hub', 'note unused for 30 days: dusty', 'note unused for 30 days: helper:scout',
    'skip Directory ratings not read: index.json: HTTP 404',
  ]);
});

test('setup advice: a skill loads twice in Codex by the plugin version it loads, not by a cached prerelease of it', () => {
  const { home, advice } = machine();
  const skill = (...folder: string[]) => {
    mkdirSync(join(home, ...folder), { recursive: true });
    writeFileSync(join(home, ...folder, 'SKILL.md'), '---\nname: any\n---\n');
  };
  const cache = ['codex', 'plugins', 'cache', 'hub', 'helper'];
  skill(...cache, '1.2.0-beta.1', 'skills', 'dropped');
  skill(...cache, '1.2.0', 'skills', 'kept');
  skill('.agents', 'skills', 'dropped');
  skill('.agents', 'skills', 'kept');
  writeFileSync(join(home, 'codex', 'config.toml'), '[plugins."helper@hub"]\nenabled = true\n');
  const twice = advice(directory(home, {})).flatMap((l) => /^note loaded twice: (\S+) in Codex/.exec(l)?.[1] ?? []);
  assert.deepEqual(twice, ['kept']);
});

test('setup advice: the Directory\'s score and flags of each installed skill and plugin, a commit it did not rate, and an unrated one', () => {
  const { home, advice } = machine();
  // The skills CLI's lock and a plugin from a GitHub marketplace, as installed.
  mkdirSync(join(home, '.agents'), { recursive: true });
  writeFileSync(join(home, '.agents', '.skill-lock.json'), JSON.stringify({ version: 3, skills: {
    'pdf-forms': { source: 'example-org/skills', sourceType: 'github', skillPath: 'pdf-forms/SKILL.md', skillFolderHash: 'f'.repeat(40) },
    'own-notes': { source: 'someone/notes', sourceType: 'github', skillPath: 'SKILL.md', skillFolderHash: 'e'.repeat(40) },
  } }));
  const claude = join(home, 'claude'), market = join(home, 'market');
  mkdirSync(join(market, '.claude-plugin'), { recursive: true });
  writeFileSync(join(market, '.claude-plugin', 'marketplace.json'), JSON.stringify({ name: 'hub', plugins: [{ name: 'code-review', source: './code-review' }] }));
  writeFileSync(join(claude, 'plugins', 'known_marketplaces.json'), JSON.stringify({ hub: { source: { source: 'github', repo: 'example-org/plugins' }, installLocation: market } }));
  writeFileSync(join(claude, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: {
    'cedarloom@cedarloom': [{ scope: 'user', installPath: join(home, 'none'), version: '1.0.0' }],
    'code-review@hub': [{ scope: 'user', installPath: join(home, 'none'), version: '1.0.0', gitCommitSha: '1'.repeat(40) }],
  } }));
  // The same plugin in Codex, from its clone of the marketplace.
  const clone = join(home, 'codex', '.tmp', 'marketplaces', 'hub');
  mkdirSync(join(clone, '.claude-plugin'), { recursive: true });
  writeFileSync(join(clone, '.claude-plugin', 'marketplace.json'), JSON.stringify({ name: 'hub', plugins: [{ name: 'code-review', source: './code-review' }] }));
  writeFileSync(join(clone, '.codex-marketplace-install.json'), JSON.stringify({ revision: '2'.repeat(40) }));
  writeFileSync(join(home, 'codex', 'config.toml'), '[plugins."code-review@hub"]\nenabled = true\n\n[marketplaces.hub]\nsource = "https://github.com/example-org/plugins.git"\n');
  // The Directory's response, as recorded.
  const answers = directory(home, {
    'index.json': JSON.stringify({ schemaVersion: 3, items: [
      { id: 'gh.example-org.skills.pdf-forms', kind: 'skill', name: 'pdf-forms', owner: 'example-org', repo: 'skills', score: 84.08, flagCount: 1 },
      { id: 'gh.example-org.plugins.code-review', kind: 'plugin', name: 'code-review', owner: 'example-org', repo: 'plugins', score: 76.12, flagCount: 0 },
    ] }),
    'records/skill/gh.example-org.skills.pdf-forms.json': JSON.stringify({ schemaVersion: 10, id: 'gh.example-org.skills.pdf-forms', flags: ['pipe-to-shell'], ratedCommit: '0'.repeat(40) }),
    'records/plugin/gh.example-org.plugins.code-review.json': JSON.stringify({ schemaVersion: 7, id: 'gh.example-org.plugins.code-review', flags: [], maintenance: { headSha: '2'.repeat(40) } }),
  });

  // Each as its item, score, flags and the commits that differ.
  const facts = advice(answers).flatMap((l) => {
    const item = /^note Directory: (\S+ \(\w+(?: in [^,]+)?), ([^)]+)\): (.*)$/.exec(l);
    return item ? [[item[1], item[2], /score ([\d.]+)/.exec(item[3] ?? '')?.[1], /flags (\S+)/.exec(item[3] ?? '')?.[1], ...(item[3] ?? '').match(/\b[0-9a-f]{12}\b/g) ?? []]] : [];
  });
  assert.deepEqual(facts.sort(), [
    ['code-review@hub (plugin in Claude Code', 'example-org/plugins/code-review', '76.12', undefined, '111111111111', '222222222222'],
    ['code-review@hub (plugin in Codex', 'example-org/plugins/code-review', '76.12', undefined],
    ['own-notes (skill', 'someone/notes', undefined, undefined],
    ['pdf-forms (skill', 'example-org/skills/pdf-forms', '84.08', 'pipe-to-shell'],
  ]);
});

test('setup advice: a Directory record over the size cap is not read', () => {
  const { home, advice } = machine();
  mkdirSync(join(home, '.agents'), { recursive: true });
  writeFileSync(join(home, '.agents', '.skill-lock.json'), JSON.stringify({ version: 3, skills: {
    'pdf-forms': { source: 'example-org/skills', sourceType: 'github', skillPath: 'pdf-forms/SKILL.md', skillFolderHash: 'f'.repeat(40) },
  } }));
  // The record is valid JSON, padded past 1 MiB: read whole, it would rate.
  const answers = directory(home, {
    'index.json': JSON.stringify({ items: [{ id: 'gh.example-org.skills.pdf-forms', kind: 'skill', score: 84.08 }] }),
    'records/skill/gh.example-org.skills.pdf-forms.json': `${' '.repeat(2 ** 20)}{"flags":[]}`,
  });

  const [line, ...more] = advice(answers);
  assert.match(line ?? '', /^skip Directory: pdf-forms /);
  assert.deepEqual(more, []);
});

test('setup advice: a malformed Directory record gives no rating', () => {
  const { home, advice } = machine();
  mkdirSync(join(home, '.agents'), { recursive: true });
  writeFileSync(join(home, '.agents', '.skill-lock.json'), JSON.stringify({ version: 3, skills: {
    'pdf-forms': { source: 'example-org/skills', sourceType: 'github', skillPath: 'pdf-forms/SKILL.md', skillFolderHash: 'f'.repeat(40) },
  } }));
  const answers = directory(home, {
    'index.json': JSON.stringify({ items: [{ id: 'gh.example-org.skills.pdf-forms', kind: 'skill', score: 84.08 }] }),
    'records/skill/gh.example-org.skills.pdf-forms.json': JSON.stringify({ flags: ['pipe-to-shell', '<b>not a flag</b>'], ratedCommit: '0'.repeat(40) }),
  });

  const [line, ...more] = advice(answers);
  assert.match(line ?? '', /^skip Directory: pdf-forms /);
  assert.deepEqual(more, []);
});

test('setup advice: a project auto memory past 200 lines or 25 KB, named by the repository of its sessions', () => {
  const { home, advice } = machine();
  const projects = join(home, 'claude', 'projects');
  const memory = (folder: string, text: string) => {
    mkdirSync(join(projects, folder, 'memory'), { recursive: true });
    writeFileSync(join(projects, folder, 'memory', 'MEMORY.md'), text);
  };
  memory('-src-app', 'rule\n'.repeat(250));
  memory('big', `${'x'.repeat(299)}\n`.repeat(100));
  memory('small', 'ok\n'.repeat(200));
  const use = { type: 'assistant', timestamp: new Date().toISOString(), message: { content: [{ type: 'tool_use', id: 't1', name: 'Read', input: {} }] } };
  writeFileSync(join(projects, '-src-app', 's1.jsonl'), `${JSON.stringify(use)}\n`);
  mkdirSync(join(home, 'state', 'cedarloom'), { recursive: true });
  writeFileSync(join(home, 'state', 'cedarloom', 'sessions.jsonl'), `${JSON.stringify({ session: 's1', repo: 'acme/app' })}\n`);

  // Each as its label and the lines and bytes that do not load.
  const facts = advice().map((l) => /^note auto memory [^:]*: ([^:]+) \(.*?(\d+) of (\d+) lines \((\d+) of (\d+) bytes\)/.exec(l)?.slice(1) ?? [l]);
  assert.deepEqual(facts.sort(), [['acme/app', '50', '250', '250', '1250'], ['big', '17', '100', '5000', '30000']]);
});

test('setup advice: a usage scan that is off leaves the use unknown and the rest told', () => {
  const { home, advice } = machine();
  mkdirSync(join(home, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(home, 'config', 'cedarloom', 'cedarloom.json'), '{ "monitor": { "scripts": false } }');
  mkdirSync(join(home, 'claude', 'projects', 'big', 'memory'), { recursive: true });
  writeFileSync(join(home, 'claude', 'projects', 'big', 'memory', 'MEMORY.md'), 'rule\n'.repeat(250));
  const [use, memory, ...more] = advice();
  assert.match(use ?? '', /^skip use in 30 days unknown: \S/);
  assert.match(memory ?? '', /^note auto memory does not fully load: big /);
  assert.deepEqual(more, []);
});
