// Holds the extension docs to the contract the code applies: each manifest on the pages of site/docs/extensions/ and what a page says it
// prints, and the example extension of site/extension-example/, run as a user runs it. CedarLoom/extension-example is a copy of that folder.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CONTRACT, manifestErrors } from '../../packages/contracts/src/manifest.mts';
import { schemaErrors, validateSchema } from '../../packages/contracts/src/schema.mts';
import { runExt } from '../../packages/extensions/src/ext.mts';
import { providerSchemas, reference, viewSchemas } from './extension-docs.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PAGES = join(root, 'site/docs/extensions');
const EXAMPLE = join(root, 'site/extension-example');

// The app's schema of a view kind's data, without `format`, a keyword the extension check does not take.
const views = JSON.parse(JSON.stringify(viewSchemas()), (key, value) => (key === 'format' ? undefined : value));
const viewErrors = (manifest, command, output) =>
  (manifest.views ?? []).filter((view) => view.command === command).flatMap((view) => validateSchema(views[view.kind], output).map((error) => `view ${view.name}: ${error}`));

// The JSON blocks of a page in order, each with its title and line.
const blocks = (text) => [...text.matchAll(/^```json(?: title="([^"]*)")?\n([\s\S]*?)^```$/gm)].map((m) => ({ title: m[1], body: m[2], line: text.slice(0, m.index).split('\n').length }));

test('every manifest in the extension docs passes the contract, and so does what a page says it prints', () => {
  const errors = [], points = new Set(), slots = new Set();
  for (const page of readdirSync(PAGES)) {
    let manifest;
    for (const { title, body, line } of blocks(readFileSync(join(PAGES, page), 'utf8'))) {
      const at = `${page}:${line}`;
      const value = JSON.parse(body);
      const prints = /^(\S+) prints$/.exec(title ?? '')?.[1];
      if (title === 'cedarloom-extension.json') {
        manifest = value;
        errors.push(...manifestErrors(manifest).map((error) => `${at}: ${error}`));
        for (const point of Object.keys(CONTRACT.points)) for (const entry of manifest[point] ?? []) {
          points.add(point);
          if (entry.slot) slots.add(entry.slot);
          if (entry.output) errors.push(...schemaErrors(entry.output).map((error) => `${at}: ${point} ${entry.name}: ${error}`));
        }
      } else if (prints) {
        // A command, an action or a check by its name, or a provider's subcommand.
        const output = ['commands', 'actions', 'checks'].flatMap((point) => manifest?.[point] ?? []).find(({ name }) => name === prints)?.output
          ?? (manifest?.providers ?? []).map(({ capability }) => providerSchemas(capability)[`${prints}.output`]).find(Boolean);
        if (!output) errors.push(`${at}: the manifest above declares no ${prints}`);
        else errors.push(...[...validateSchema(output, value), ...viewErrors(manifest, prints, value)].map((error) => `${at}: ${prints}: ${error}`));
      } else if (body.includes('"argv"')) errors.push(`${at}: a manifest needs title="cedarloom-extension.json", so this test reads it`);
    }
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(Object.keys(CONTRACT.points).filter((point) => !points.has(point)), [], 'contribution points no page shows');
  assert.deepEqual(Object.keys(CONTRACT.slots).filter((slot) => !slots.has(slot)), [], 'UI slots no page shows');
});

test('the reference explains every key of the contract', () => {
  assert.doesNotThrow(reference);
});

test('the example extension installs, takes its setting and prints what its view draws', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'extension-example-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const repo = join(dir, 'countdown');
  cpSync(EXAMPLE, repo, { recursive: true });
  // NODE_TEST_CONTEXT would make this run report to the one that started it, and pass whatever it finds.
  const { NODE_TEST_CONTEXT: _, ...env } = process.env;
  execFileSync(process.execPath, ['--test'], { cwd: repo, env });

  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: repo });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-q', '-m', 'Example');
  const ext = async (...args) => {
    let out = '', err = '';
    const status = await runExt(args, { env: { ...env, XDG_STATE_HOME: join(dir, 'state') }, isTTY: false, stdout: (s) => { out += s; }, stderr: (s) => { err += s; } });
    assert.equal(status, 0, err);
    return out;
  };
  const manifest = JSON.parse(readFileSync(join(repo, 'cedarloom-extension.json'), 'utf8'));
  await ext('add', pathToFileURL(repo).href);
  await ext('approve', 'countdown', '--confirm', 'countdown');
  await ext('set', 'countdown', 'date', '"2000-01-01"');
  const shown = JSON.parse(await ext('view', 'countdown', 'countdown'));
  assert.deepEqual(shown, { stats: [{ label: 'Days left', value: 0, detail: 'until 2000-01-01' }] });
  assert.deepEqual(viewErrors(manifest, 'days-left', shown), []);
});
