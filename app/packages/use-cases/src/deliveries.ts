import { HookList, HookTest, NotifyTest } from '@cedarloom/core';
import type { z } from 'zod';
import { document, whole } from './command-output.ts';
import type { Exec } from './command-runner.ts';
import type { Opened } from './opened.ts';

// A test that failed exits 1 with its whole document.
const tested = async <T>(exec: Exec, args: readonly string[], schema: z.ZodType<T>): Promise<Opened<T>> => {
  const read = await document(exec, 'cedarloom', args, schema);
  return read.ok ? { ok: true, value: read.value.data } : read;
};

/** Sends a test notice to every place notifications go. */
export const notifyTest = (exec: Exec): Promise<Opened<NotifyTest>> =>
  tested(exec, ['notify', 'test', '--json'], NotifyTest);

export const hookList = (exec: Exec): Promise<Opened<HookList>> =>
  whole(exec, 'cedarloom', ['hooks', 'list', '--json'], HookList);

/** Checks a sender without filing a ticket. */
export const hookTest = (exec: Exec, name: string): Promise<Opened<HookTest>> =>
  tested(exec, ['hooks', 'test', name, '--json'], HookTest);
