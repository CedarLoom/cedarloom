// What the ext commands share: their streams and settings, and the reading of their flags, commits and catalog.
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';
import { FULL_SHA } from '@cedarloom/contracts/manifest';
import { escaped } from '@cedarloom/shared/child';
import { dashValues } from '@cedarloom/shared/dash-values';
import { loadCatalog } from './catalog.mts';
import { fail, usage } from './store.mts';
export type Runtime = {
  catalogFile: string;
  stdin: NodeJS.ReadableStream;
  stdout: (s: string) => void;
  stderr: (s: string) => void;
  isTTY: boolean;
  env: NodeJS.ProcessEnv;
  timeoutMs?: number;
  maxOutputBytes?: number;
};

const COMMIT = /^[0-9a-fA-F]{40}$|^[0-9a-fA-F]{64}$/;
// The flags and positionals of an ext command line; whatever parseArgs refuses is a usage error.
export function parseFlags<const O extends ParseArgsOptionsConfig>(args: string[], options: O, form: string) {
  try { return parseArgs({ args: dashValues(args, options), options, allowPositionals: true }); } catch { return usage(form); }
}
// The lowercase full commit of a --commit value, if given.
export function commitOption(value: string | undefined, command: string): string | undefined {
  if (value === undefined) return undefined;
  if (!COMMIT.test(value)) usage(`${command}: --commit must be a full 40- or 64-character hex commit id`);
  return value.toLowerCase();
}

export function loadCatalogOrFail(file: string) {
  try {
    return loadCatalog(file);
  } catch (e) {
    fail(e instanceof Error ? e.message : escaped(String(e)));
  }
}

// The full commit a --commit option names.
export function commitArg(value: string, usageText: string): string {
  if (!FULL_SHA.test(value)) usage(usageText);
  return value;
}
