import { basename } from 'node:path';
import type { Refusal } from '@cedarloom/core';
import type { z } from 'zod';

/** How a process ended; status null: it did not start, or a signal stopped it. */
export interface Executed {
  status: number | null;
  stdout: string;
  stderr: string;
}
/** Runs a program with an argument array, never through a shell, in cwd with input on its standard input. */
export type Exec = (program: string, args: readonly string[], options: { cwd: string; input?: string }) => Executed;

export type Output<T> = { value: T } | { refusal: Refusal };

// The program and its words up to the first flag, such as "gh issue list": the rest may be long or hold a query.
const commandOf = (program: string, args: readonly string[]): string => {
  const flag = args.findIndex((arg) => arg.startsWith('-'));
  return [basename(program), ...args.slice(0, flag === -1 ? args.length : flag)].join(' ');
};

export const failed = (program: string, args: readonly string[], { status, stderr }: Executed): Refusal => ({
  code: 'process.failed',
  params: { command: commandOf(program, args), status, stderr: stderr.trim() },
});

/** Text a process printed, parsed as JSON and checked against the schema. */
export const parsedOutput = <T>(text: string, schema: z.ZodType<T>, command: string): Output<T> => {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { refusal: { code: 'process.output-invalid', params: { command } } };
  }
  const parsed = schema.safeParse(value);
  return parsed.success ? { value: parsed.data } : { refusal: { code: 'process.output-invalid', params: { command } } };
};

/**
 * Runs programs in cwd: exec gives how a run ended, text the standard output of a run that exited 0, json that output
 * parsed and checked.
 */
export const runnerOf = (exec: Exec, cwd: string) => {
  const raw = (program: string, args: readonly string[]): Executed => exec(program, args, { cwd });
  const text = (program: string, args: readonly string[], input?: string): Output<string> => {
    const ran = exec(program, args, input === undefined ? { cwd } : { cwd, input });
    return ran.status === 0 ? { value: ran.stdout } : { refusal: failed(program, args, ran) };
  };
  const json = <T>(program: string, args: readonly string[], schema: z.ZodType<T>, input?: string): Output<T> => {
    const output = text(program, args, input);
    return 'refusal' in output ? output : parsedOutput(output.value, schema, commandOf(program, args));
  };
  return { exec: raw, text, json };
};
export type Runner = ReturnType<typeof runnerOf>;
