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

  it('refuses to revert a write of a key that a later write changed again', async () => {
    const entries = HistoryDocument.parse(JSON.parse(HISTORY));
    const later = { ...entries[0], at: '2026-12-14T16:00:00.000Z' };
    const { exec, ran } = fake(JSON.stringify([later, ...entries]));
    const done = await historyRevert(exec, { at: '2026-12-14T15:10:00.000Z', target: 'user daysKept' });
    expect([done.ok, !done.ok && done.refusal.code]).toEqual([false, 'history.not-revertable']);
    expect(ran).toEqual(["cedarloom history --json --since 2026-12-14T15:10:00.000Z"]);
  });
});
