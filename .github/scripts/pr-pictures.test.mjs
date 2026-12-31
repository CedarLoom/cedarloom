import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { collect, lacksPicture, withPart } from './pr-pictures.mjs';

const SCRIPT = fileURLToPath(new URL('./pr-pictures.mjs', import.meta.url));

// A `gh` on PATH that holds the pull request's text in body.md and the run's artifacts in run/. `pr edit` does as GitHub: it takes a user's
// token alone and puts an address in place of each file it uploads.
const GH = `#!/usr/bin/env node
const { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } = require('node:fs');
const { basename } = require('node:path');
const [a, b, ...rest] = process.argv.slice(2), after = (flag) => rest[rest.indexOf(flag) + 1], body = 'body.md';
if (a === 'run') cpSync('run', after('--dir'), { recursive: true });
else if (a === 'pr') {
  if (process.env.GH_TOKEN !== 'user') { console.error('attaching files requires write access to the repository'); process.exit(1); }
  let text = readFileSync(after('--body-file'), 'utf8');
  rest.forEach((x, i) => { if (rest[i - 1] === '--attach') text = text.replace('](' + basename(x) + ')', '](https://github.com/user-attachments/assets/' + basename(x, '.png') + ')'); });
  writeFileSync(body, text);
} else if (process.argv.includes('PATCH')) writeFileSync(body, JSON.parse(readFileSync(0, 'utf8')).body);
else if (b.includes('/files')) console.log(readFileSync('files.jsonl', 'utf8'));
else if (b.includes('/artifacts')) console.log(existsSync('run') ? readdirSync('run').join('\\n') : '');
else console.log(JSON.stringify({ draft: false, user: { type: 'User' }, body: readFileSync(body, 'utf8'), base: { sha: 'b0', repo: { full_name: 'o/r' } }, head: { repo: { full_name: process.env.HEAD_REPO ?? 'o/r' } } }));
`;

// Runs a mode of the script on a pull request that changes a view, whose run rendered home differently and page for the first time.
function onPull(t, { pictures = true, body = '## Summary\n\nText.' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pr-pictures-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const put = (path, text) => { mkdirSync(join(dir, path, '..'), { recursive: true }); writeFileSync(join(dir, path), text, { mode: 0o755 }); };
  put('bin/gh', GH);
  put('body.md', body);
  put('files.jsonl', '{"filename":"app/packages/ui/src/home.tsx","status":"modified"}');
  if (pictures) for (const [file, text] of [['before/home-dark', 'old'], ['after/home-dark', 'new'], ['after/page-light', 'page']]) put(`run/pictures-1/${file}.png`, text);
  return (mode, env = {}) => {
    const r = spawnSync(process.execPath, [SCRIPT, mode, '7', '42'], { cwd: dir, encoding: 'utf8', env: { PATH: `${join(dir, 'bin')}${delimiter}${process.env.PATH}`, GH_TOKEN: 'workflow', ...env } });
    return { status: r.status, out: r.stdout + r.stderr, body: readFileSync(join(dir, 'body.md'), 'utf8') };
  };
}

test('pr-pictures: a run keeps the pictures that differ from the base, with the base one, and none that is the same', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pr-pictures-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const [before, after, out] = ['b', 'a', 'out'].map((name) => join(dir, name));
  for (const [folder, files] of [[before, { 'home-dark': 'old', 'same-dark': 'same' }], [after, { 'home-dark': 'new', 'same-dark': 'same', 'page-dark': 'page' }]]) {
    mkdirSync(folder);
    for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, `${name}.png`), text);
  }
  collect(before, after, out);
  assert.deepEqual([readdirSync(join(out, 'before')), readdirSync(join(out, 'after')).sort()], [['home-dark.png'], ['home-dark.png', 'page-dark.png']]);
  assert.deepEqual([readFileSync(join(out, 'before/home-dark.png'), 'utf8'), readFileSync(join(out, 'after/home-dark.png'), 'utf8')], ['old', 'new']);
  collect(before, before, join(dir, 'none'));
  assert.equal(existsSync(join(dir, 'none')), false);
});

test('pr-pictures: the Summary shows both pictures of a changed view, uploaded, and a second run with the same ones changes nothing', (t) => {
  const run = onPull(t);
  const first = run('fill', { PICTURES_TOKEN: 'user' });
  assert.equal(first.status, 0, first.out);
  const at = 'https://github.com/user-attachments/assets';
  assert.ok(first.body.includes(`| home, dark<br>![home, dark, before](${at}/before-home-dark) | home, dark<br>![home, dark, after](${at}/after-home-dark) |\n| New | page, light<br>![page, light, after](${at}/after-page-light) |`), first.body);
  const second = run('fill', { PICTURES_TOKEN: 'user' });
  assert.match(second.out, /Nothing to change/);
  assert.equal(second.body, first.body);
});

test('pr-pictures: a picture that is not uploaded shows as N/A with its run, and the next run tries again', (t) => {
  const run = onPull(t);
  for (const env of [{}, { PICTURES_TOKEN: 'workflow' }]) {
    const { status, out, body } = run('fill', env);
    assert.deepEqual([status, /::warning::/.test(out)], [0, true], out);
    assert.ok(body.includes('| New | page, light<br>N/A ([not uploaded](https://github.com/o/r/actions/runs/42)) |'), body);
    assert.doesNotMatch(body, /!\[/);
  }
  assert.match(run('fill', { PICTURES_TOKEN: 'user' }).body, /user-attachments\/assets\/after-home-dark/);
});

test('pr-pictures: a changed picture of the run passes a changed view; without one, or from a fork, the text has to show it', (t) => {
  assert.equal(onPull(t)('check').status, 0);
  assert.equal(onPull(t)('check', { HEAD_REPO: 'fork/r' }).status, 1);
  assert.equal(onPull(t, { pictures: false })('check').status, 1);
  assert.equal(onPull(t, { pictures: false, body: 'No user-visible change: a rename.' })('check').status, 0);
});

test('pr-pictures: its part goes to the end of the Summary, is replaced there and leaves the rest as it is', () => {
  const text = '## Summary\r\n\r\nMine, $& kept.\r\n\r\n## Risk\r\n\r\nLow.';
  const first = withPart(text, 'one $&');
  assert.equal(first, '## Summary\r\n\r\nMine, $& kept.\n\n<!-- pictures:start -->\none $&\n<!-- pictures:end -->\n\n## Risk\r\n\r\nLow.');
  assert.equal(withPart(first, 'two $&'), first.replace('one', 'two'));
  assert.equal(withPart(withPart(text, 'one $&', 'a1'), 'one $&'), first);
  assert.equal(withPart(first, 'one $&'), first);
  assert.equal(withPart(text, ''), text);
  // A marker whose partner a person deleted never takes the text up to the next part with it.
  assert.equal(withPart(`<!-- pictures:start -->\nMine.\n${first}`, 'two $&'), `<!-- pictures:start -->\nMine.\n${first.replace('one', 'two')}`);
});

test('pr-pictures: a changed view needs a picture or a reason, and what the template says in a comment is neither', () => {
  const view = [{ filename: 'app/packages/ui/src/home.tsx' }];
  assert.equal(lacksPicture(view, '## Summary\n\nText.\n\nNo user-visible change\n\n<!-- ![a](b)\nNo user-visible change: why -->'), true);
  assert.equal(lacksPicture(view, 'No user-visible change: <why>'), true);
  assert.equal(lacksPicture(view, 'Text.\n\nNo user-visible change: a rename.'), false);
  assert.equal(lacksPicture(view, '| New | ![home](u) |'), false);
  assert.equal(lacksPicture(view, '<img width="9" src="u">'), false);
  assert.equal(lacksPicture([{ filename: 'app/packages/ui/src/home.ts' }], ''), false);
});
