import { readFileSync } from 'node:fs';
import { HistoryDocument } from '@cedarloom/core';
import { describe, expect, it } from 'vitest';
import type { Exec } from './command-runner.ts';
import { historyEntries, historyRevert } from './history.ts';

const HISTORY = readFileSync(new URL('fixtures/history.json', import.meta.url), 'utf8');
const fake = (history = HISTORY) => {
  const ran: string[] = [];
  const exec: Exec = async (command, args) => {
    ran.push([command, ...args].join(' '));
    return { exitCode: 0, stdout: args[0] === 'history' ? history : 'written\n', stderr: '' };
  };
  return { exec, ran };
};

// Reverts a write of the user config's models.build.model, from opus to sonnet, which a later action followed.
const followedBy = async (later: object) => {
  const [first] = HistoryDocument.parse(JSON.parse(HISTORY));
  const config = { scope: 'user', key: 'models.build.model', before: 'opus', after: 'sonnet', redacted: false };
  const edit = { ...first, target: 'user models.build.model', config };
  const next = { ...edit, at: '2026-12-14T16:00:00.000Z', ...later };
  const { exec, ran } = fake(JSON.stringify([next, edit]));
  const done = await historyRevert(exec, { at: '2026-12-14T15:10:00.000Z', target: 'user models.build.model' });
  return { refused: done.ok ? null : done.refusal.code, wrote: ran.slice(1) };
};
const write = (scope: string, key: string) => ({
  config: { scope, key, before: null, after: null, redacted: true },
});

describe('history', () => {
  it('reads the entries of a window', async () => {
    const { exec, ran } = fake();
    const read = await historyEntries(exec, { since: '24h' });
    expect(ran).toEqual(['cedarloom history --json --since 24h']);
    expect(read.ok && read.value.entries.map((e) => e.target)).toEqual([
      'user daysKept',
      'user notify.ntfy',
      'acme/app#45',
      'acme/site#7',
    ]);
  });

  it('reverts a config write with the config set of the value it replaced', async () => {
    const { exec, ran } = fake();
    const done = await historyRevert(exec, { at: '2026-12-14T15:10:00.000Z', target: 'user daysKept' });
    expect(done.ok).toBe(true);
    expect(ran).toEqual([
      'cedarloom history --json --since 2026-12-14T15:10:00.000Z',
      'cedarloom config set daysKept 14',
    ]);
  });

  it.each([
    ['a redacted value', '2026-12-14T14:52:07.311Z', 'user notify.ntfy', 'history.not-revertable'],
    ['an action that is no config write', '2026-12-14T14:30:00.000Z', 'acme/app#45', 'history.not-revertable'],
    ['an entry the history does not hold', '2026-12-14T10:00:00.000Z', 'user daysKept', 'history.not-found'],
  ])('refuses to revert %s', async (_, at, target, code) => {
    const { exec, ran } = fake();
    const done = await historyRevert(exec, { at, target });
    expect([done.ok, !done.ok && done.refusal.code]).toEqual([false, code]);
    expect(ran).toEqual([`cedarloom history --json --since ${at}`]);
  });
});

describe('history: a revert after a later write', () => {
  it.each([
    ['the same key', write('user', 'models.build.model')],
    ['a parent of it', write('user', 'models.build')],
    ['a child of it', write('user', 'models.build.model.name')],
    ['the same key by another command', { command: 'setup', ...write('user', 'models.build.model') }],
  ])('refuses to revert a write that a later one of %s followed', async (_, later) => {
    expect(await followedBy(later)).toEqual({ refused: 'history.not-revertable', wrote: [] });
  });

  it.each([
    [
      'its repository',
      { repo: 'Acme/app', ...write('local', 'merge') },
      'repos.acme/app.merge',
      'history.not-revertable',
    ],
    ['its owner', { repo: 'acme/app', ...write('owner', 'merge') }, 'owners.acme.merge', 'history.not-revertable'],
    ['a repository named alike', { repo: 'acme/app.docs', ...write('local', 'merge') }, 'repos.acme/app', null],
  ])('sees a later write in the scope of %s', async (_, by, key, refused) => {
    const [first] = HistoryDocument.parse(JSON.parse(HISTORY));
    const config = { scope: 'user', key, before: true, after: false, redacted: false };
    const edit = { ...first, target: `user ${key}`, config };
    const later = { ...edit, at: '2026-12-14T16:00:00.000Z', ...by };
    const { exec } = fake(JSON.stringify([later, edit]));
    const done = await historyRevert(exec, { at: '2026-12-14T15:10:00.000Z', target: `user ${key}` });
    expect(done.ok ? null : done.refusal.code).toBe(refused);
  });

  it.each([
    ['the same key in another scope', write('project', 'models.build.model')],
    ['another key with the same start', write('user', 'models.build.models')],
    ['the same key that was refused', { outcome: 'refused', ...write('user', 'models.build.model') }],
  ])('reverts a write that a later one of %s followed', async (_, later) => {
    expect(await followedBy(later)).toEqual({
      refused: null,
      wrote: ['cedarloom config set models.build.model "opus"'],
    });
  });
});
