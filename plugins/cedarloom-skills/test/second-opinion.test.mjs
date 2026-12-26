import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { fakeCli } from './fake-cli.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SKILL_DIR = join(ROOT, 'skills/second-opinion');
const ASK = join(SKILL_DIR, 'scripts/ask.mts');

const PROJECT = {
  'src/add.js': 'export const add = (a, b) => a - b;\n',
  'src/.env': 'TOKEN=not-for-others\n',
  'src/.claude/settings.json': '{}\n',
  'src/.agents/hooks.json': '{}\n',
  'src/.agents/mcp_config.json': '{}\n',
  'src/.agents/plugins/own/plugin.json': '{}\n',
  'other/private.txt': 'not in scope\n',
  'question.md': 'Does add do what its name says?\n',
};

// A project folder, a PATH folder with the fake CLIs (name: body of a Node script) and a log folder they can write to.
function setup(t, clis) {
  const base = mkdtempSync(join(tmpdir(), 'second-opinion-test-'));
  t.after(() => rmSync(base, { recursive: true, force: true, maxRetries: 5 }));
  const [project, bin, log] = ['project', 'bin', 'log'].map((name) => join(base, name));
  for (const folder of [project, bin, log]) mkdirSync(folder);
  for (const [file, text] of Object.entries(PROJECT)) {
    mkdirSync(dirname(join(project, file)), { recursive: true });
    writeFileSync(join(project, file), text);
  }
  for (const [name, body] of Object.entries(clis)) fakeCli(bin, name, body);
  const ask = (...args) => {
    const r = spawnSync(process.execPath, [ASK, ...args], {
      cwd: project,
      env: { ...process.env, PATH: bin, LOG: log, GIT_DIR: join(base, 'elsewhere') },
      encoding: 'utf8',
      timeout: 30_000,
      killSignal: 'SIGKILL',
      windowsHide: true,
    });
    return { status: r.status, stderr: r.stderr, json: r.stdout.startsWith('{') ? JSON.parse(r.stdout) : undefined, stdout: r.stdout };
  };
  return { project, log, ask };
}

// Records how it was started, then prints `answer`, an expression.
const recording = (name, answer) => `
const fs = require('node:fs');
const stdin = fs.readFileSync(0, 'utf8');
const files = fs.readdirSync('.', { recursive: true, withFileTypes: true }).filter((e) => !e.isDirectory()).map((e) => require('node:path').join(e.parentPath, e.name).replaceAll('\\\\', '/')).sort();
fs.writeFileSync(process.env.LOG + '/${name}.json', JSON.stringify({ argv: process.argv.slice(2), stdin, files, cwd: process.cwd(), gitDir: process.env.GIT_DIR ?? null }));
console.log(${answer});`;

const ANSWERING = {
  claude: recording('claude', `JSON.stringify({ is_error: false, result: 'No, from claude' })`),
  codex: recording('codex', `'No, from codex'`),
  opencode: recording('opencode', `'\\x1b[0mNo, from opencode'`),
};

test('every vendor gets the same brief, read-only, in a folder that holds only the scope', (t) => {
  const { project, log, ask } = setup(t, ANSWERING);
  symlinkSync(join(project, 'other/private.txt'), join(project, 'src/link.txt'));
  const r = ask('run', '--question', 'question.md', '--path', join(project, 'src'), '--ask', 'claude=opus', '--ask', 'codex', '--ask', 'opencode=free/model');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.json.answered, ['claude', 'codex', 'opencode']);
  assert.deepEqual(r.json.droppedOut, []);
  assert.equal(r.json.note, undefined);
  assert.deepEqual(r.json.leftOut, ['src/.agents/hooks.json', 'src/.agents/mcp_config.json', 'src/.agents/plugins/own/plugin.json', 'src/.claude/settings.json', 'src/.env']);
  assert.deepEqual(r.json.results.map(({ vendor, model, answer }) => [vendor, model, answer]), [
    ['claude', 'opus', 'No, from claude'],
    ['codex', null, 'No, from codex'],
    ['opencode', 'free/model', 'No, from opencode'],
  ]);

  const seen = Object.fromEntries(Object.keys(ANSWERING).map((name) => [name, JSON.parse(readFileSync(join(log, `${name}.json`), 'utf8'))]));
  const brief = seen.claude.stdin;
  assert.match(brief, /Answer only, change nothing/);
  assert.match(brief, /^- src$/m);
  assert.match(brief, /Does add do what its name says\?$/);
  assert.equal(brief, ask('brief', '--question', 'question.md', '--path', 'src').stdout.trimEnd());
  assert.deepEqual(seen.claude.argv, ['-p', '--output-format', 'json', '--strict-mcp-config', '--tools', 'Read,Grep,Glob', '--no-session-persistence', '--model', 'opus']);
  assert.deepEqual([seen.codex.argv, seen.codex.stdin], [['exec', '--sandbox', 'read-only', '--ephemeral', '--skip-git-repo-check', '--color', 'never', '-'], brief]);
  assert.deepEqual([seen.opencode.argv, seen.opencode.stdin], [['run', '--agent', 'plan', '--model', 'free/model'], brief]);
  for (const { files, cwd, gitDir } of Object.values(seen)) {
    assert.deepEqual(files, ['src/add.js']);
    assert.equal(gitDir, null);
    assert.throws(() => readFileSync(join(cwd, 'src/add.js')), { code: 'ENOENT' }, 'the temporary folder is removed');
  }
});

test('antigravity takes the brief as an argument: a program gets it whole, a batch file is not started', (t) => {
  const { log, ask } = setup(t, { agy: recording('agy', `JSON.stringify({ status: 'SUCCESS', response: 'No, from agy', denied_actions: [{ action: 'write_file' }] })`) });
  const r = ask('run', '--question', 'question.md', '--path', 'src', '--ask', 'antigravity=gemini-x');
  const [result] = r.json.results;
  // Antigravity installs a program on every system; the fake one is a batch file on Windows, which takes no line break.
  if (process.platform === 'win32') {
    assert.deepEqual([r.status, result.status], [1, 'failed']);
    assert.match(result.reason, /line break/);
    assert.throws(() => readFileSync(join(log, 'agy.json')), { code: 'ENOENT' });
    return;
  }
  assert.deepEqual([r.status, result.answer, result.denied], [0, 'No, from agy', ['write_file']]);
  const brief = ask('brief', '--question', 'question.md', '--path', 'src').stdout.trimEnd();
  assert.deepEqual(JSON.parse(readFileSync(join(log, 'agy.json'), 'utf8')).argv, ['--mode', 'plan', '--output-format', 'json', '--model', 'gemini-x', '-p', brief]);
});

test('a vendor that is missing, signed out or at its limit is named, and a lone answer is said', (t) => {
  const { ask } = setup(t, {
    claude: `console.log(JSON.stringify({ is_error: true, result: 'Not logged in. Please run /login' })); process.exitCode = 1;`,
    codex: `console.error('Error: quota exceeded for this model'); process.exitCode = 1;`,
    opencode: `console.log('The rate limit in the code is wrong.')`,
  });
  const r = ask('run', '--question', 'question.md', '--ask', 'claude', '--ask', 'codex', '--ask', 'antigravity', '--ask', 'opencode');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.json.answered, ['opencode']);
  assert.deepEqual(r.json.droppedOut, ['claude: signed out', 'codex: usage limit', 'antigravity: missing']);
  assert.equal(r.json.note, 'only opencode answered');
  assert.equal(r.json.results[0].reason, 'Not logged in. Please run /login');
  assert.equal(r.json.results[1].reason, 'Error: quota exceeded for this model');
});

test('at the time limit a CLI ends together with the program it started', async (t) => {
  const beat = `const fs = require('node:fs'); setInterval(() => fs.appendFileSync(process.env.LOG + '/beat', '.'), 50);`;
  const { log, ask } = setup(t, {
    codex: `require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(beat)}], { stdio: 'inherit' }); setInterval(() => {}, 1000);`,
  });
  const r = ask('run', '--question', 'question.md', '--ask', 'codex', '--minutes', '0.05');
  assert.equal(r.status, 1, r.stderr);
  assert.deepEqual(r.json.droppedOut, ['codex: timed out']);
  assert.equal(r.json.note, 'no vendor answered');
  const beats = readFileSync(join(log, 'beat'), 'utf8').length;
  assert.ok(beats > 0);
  await sleep(300);
  assert.equal(readFileSync(join(log, 'beat'), 'utf8').length, beats);
});

test('bad input starts no CLI', (t) => {
  const { log, ask } = setup(t, ANSWERING);
  const run = (...args) => ask('run', '--question', 'question.md', ...args);
  for (const [r, message] of [
    [run(), /--ask <vendor>/],
    [run('--ask', 'other'), /other is no vendor/],
    [run('--ask', 'claude', '--ask', 'claude=opus'), /claude is named twice/],
    [run('--ask', 'claude=--dangerous'), /is no model name/],
    [run('--ask', 'claude', '--path', '../log'), /outside the working folder/],
    [run('--ask', 'claude', '--path', 'gone'), /names no file/],
    [run('--ask', 'claude', '--minutes', '0'), /--minutes takes/],
    [ask('run', '--ask', 'claude'), /--question <file> is missing/],
  ]) {
    assert.equal(r.status, 2);
    assert.match(r.stderr, message);
  }
  assert.throws(() => readFileSync(join(log, 'claude.json')), { code: 'ENOENT' });
});

test('list names the installed CLIs', (t) => {
  const { ask } = setup(t, { agy: '' });
  const { claude, codex, antigravity, opencode } = ask('list').json;
  assert.match(antigravity, /[\\/]bin[\\/]agy(?:\.CMD)?$/);
  assert.deepEqual([claude, codex, opencode], [null, null, null]);
});
