import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { z } from 'zod';
import { answerStore } from './answer-store.ts';

const Steps = z.strictObject({ steps: z.array(z.string()) });

// A state folder and a user config, and the store an app of `version` opens on them `minutes` after the first.
const opened = () => {
  const root = mkdtempSync(join(tmpdir(), 'answers-'));
  onTestFinished(() => rmSync(root, { recursive: true }));
  const folder = join(root, 'app-answers');
  const config = join(root, 'cedarloom', 'cedarloom.json');
  mkdirSync(join(root, 'cedarloom'));
  writeFileSync(config, '{}');
  const failed: unknown[] = [];
  const app = ({ version = '1.0.0', minutes = 0 } = {}) =>
    answerStore({
      folder,
      env: { XDG_CONFIG_HOME: root },
      home: root,
      version,
      clock: { now: () => new Date(Date.UTC(2026, 11, 24, 6, minutes)) },
      fail: (error) => failed.push(error),
    });
  const files = () => readdirSync(folder).map((name) => join(folder, name));
  return { app, config, folder, files, failed };
};

describe('answerStore', () => {
  it('gives the answer to the next app with its age, from a file only the user can read', () => {
    const { app, folder, files, failed } = opened();
    app().of('todo', Steps).begin()({ steps: ['a'] });
    expect(app({ minutes: 5 }).of('todo', Steps).load()).toEqual({ value: { steps: ['a'] }, age: 300_000 });
    expect(app().of('overview', Steps).load()).toBeNull();
    // Windows has no such modes: Node.js gives 0o666 for whatever its user may write.
    expect([statSync(folder), ...files().map((file) => statSync(file))].map(({ mode }) => mode & 0o777)).toEqual(
      process.platform === 'win32' ? [0o666, 0o666] : [0o700, 0o600],
    );
    expect(failed).toEqual([]);
  });

  it('gives no answer of another version, another config, another shape or a time to come, nor one dropped', () => {
    const { app, config } = opened();
    app({ minutes: 5 }).of('todo', Steps).begin()({ steps: ['a'] });
    const later = { minutes: 6 };
    expect(
      app({ ...later, version: '1.0.1' })
        .of('todo', Steps)
        .load(),
    ).toBeNull();
    expect(
      app(later)
        .of('todo', z.strictObject({ steps: z.array(z.number()) }))
        .load(),
    ).toBeNull();
    expect(app({ minutes: 4 }).of('todo', Steps).load()).toBeNull();
    writeFileSync(config, '{"a":1}');
    expect(app(later).of('todo', Steps).load()).toBeNull();
    writeFileSync(config, '{}');
    expect(app(later).of('todo', Steps).load()).not.toBeNull();
    app(later).of('todo', Steps).drop();
    expect(app(later).of('todo', Steps).load()).toBeNull();
  });

  it('gives no answer whose read started before the config changed', () => {
    const { app, config } = opened();
    const store = app().of('todo', Steps).begin();
    writeFileSync(config, '{"a":1}');
    store({ steps: ['a'] });
    expect(app().of('todo', Steps).load()).toBeNull();
  });
});

describe('the files of answerStore', () => {
  it('stores no text with the shape of a secret', () => {
    const { app, files } = opened();
    const secret = `ghp_${'a1B2'.repeat(9)}`;
    app().of('todo', Steps).begin()({ steps: [`token ${secret}`, 'b'] });
    expect(files().map((file) => readFileSync(file, 'utf8').includes(secret))).toEqual([false]);
    expect(app().of('todo', Steps).load()?.value.steps[1]).toBe('b');
  });

  it('drops the older answer for one too large to store, and keeps the newest 50', () => {
    const { app, files } = opened();
    const todo = app().of('todo', Steps);
    todo.begin()({ steps: ['a'] });
    todo.begin()({ steps: ['a'.repeat(4 * 1024 * 1024)] });
    expect([todo.load(), files()]).toEqual([null, []]);
    for (let index = 0; index < 52; index++) app().of(`cost ${index}`, Steps).begin()({ steps: [] });
    expect(files()).toHaveLength(50);
  });

  it('clears every answer, also those of an earlier app', () => {
    const { app } = opened();
    app().of('report 7d', Steps).begin()({ steps: ['a'] });
    app({ minutes: 1 }).clear();
    expect(app({ minutes: 1 }).of('report 7d', Steps).load()).toBeNull();
  });

  it('reports a file it cannot read and gives no answer', () => {
    const { app, files, failed } = opened();
    app().of('todo', Steps).begin()({ steps: ['a'] });
    const [file = ''] = files();
    writeFileSync(file, '{');
    expect([app().of('todo', Steps).load(), failed]).toEqual([null, []]);
    rmSync(file);
    mkdirSync(file);
    expect(app().of('todo', Steps).load()).toBeNull();
    expect(failed).toHaveLength(1);
  });
});
