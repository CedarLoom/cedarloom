import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  FlowCatalog,
  type FlowDraftBody,
  FlowList,
  FlowPreviewResult,
  FlowResolve,
  type FlowSaveBody,
  FlowSaveResult,
  FlowShow,
  type FlowShowResult,
  FlowValidateResult,
  MAX_FLOW_BYTES,
  type Refusal,
} from '@cedarloom/core';
import type { z } from 'zod';
import { document, failed, whole } from './cedarloom.ts';
import type { Exec } from './command-runner.ts';
import type { Opened } from './store.ts';

// `cedarloom flow save` prints `<file>: planHash mismatch: <actual>, expected <expected>` (flows.mts) or
// `flow template planHash mismatch: expected <expected>, actual <actual>` (flow.mts).
const CLI_MISMATCH = /planHash mismatch:\s*([^,\n]+),\s*expected\s+([^\s\n]+)/;
const CORE_MISMATCH = /planHash mismatch:\s*expected\s+([^,\n]+),\s*actual\s+([^\s\n]+)/;

const SAID = 500;

const cleanMessage = (stderr: string, tempFile: string): string => {
  const flat = stderr
    .replaceAll(tempFile, 'draft.flow.json')
    .trim()
    .split(/\s*\n\s*/)
    .join(' ');
  return flat.length > SAID ? `${flat.slice(0, SAID)}…` : flat;
};

const templateIdOf = (template: Record<string, unknown>): string =>
  typeof template['id'] === 'string' && template['id'] !== '' ? template['id'] : 'draft';

const mismatchOf = (stderr: string, id: string): Refusal | null => {
  const cli = CLI_MISMATCH.exec(stderr);
  if (cli?.[1] !== undefined && cli[2] !== undefined) {
    return { code: 'flow.conflict', params: { id, actual: cli[1].trim(), expected: cli[2].trim() } };
  }
  const core = CORE_MISMATCH.exec(stderr);
  if (core?.[1] !== undefined && core[2] !== undefined) {
    return { code: 'flow.conflict', params: { id, expected: core[1].trim(), actual: core[2].trim() } };
  }
  return null;
};

const sanitizeRefusal = (refusal: Refusal, tempFile: string): Refusal => {
  const next: Record<string, Refusal['params'][string]> = {};
  for (const [key, value] of Object.entries(refusal.params)) {
    next[key] = typeof value === 'string' ? value.replaceAll(tempFile, 'draft.flow.json') : value;
  }
  return { code: refusal.code, params: next };
};

// Writes the draft template JSON to a private temp file outside any repository, runs `use`, and removes the folder.
const withDraftFile = async <T>(
  template: Record<string, unknown>,
  use: (file: string) => Promise<Opened<T>>,
): Promise<Opened<T>> => {
  const serialized = `${JSON.stringify(template, null, 2)}\n`;
  if (Buffer.byteLength(serialized, 'utf8') > MAX_FLOW_BYTES) {
    return { ok: false, refusal: { code: 'flow.size', params: { max: MAX_FLOW_BYTES } } };
  }
  const dir = await mkdtemp(join(tmpdir(), 'cedarloom-flow-'));
  const file = join(dir, 'draft.flow.json');
  try {
    await writeFile(file, serialized, { encoding: 'utf8', mode: 0o600 });
    const done = await use(file);
    return done.ok ? done : { ok: false, refusal: sanitizeRefusal(done.refusal, file) };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
};

const classifyDraftFailure = (
  sub: 'validate' | 'preview' | 'save',
  template: Record<string, unknown>,
  refusal: Refusal,
  file: string,
): Refusal => {
  const { message, exitCode } = refusal.params;
  if (typeof message !== 'string') return refusal;
  if (sub === 'save') {
    const conflict = mismatchOf(message, templateIdOf(template));
    if (conflict !== null) return conflict;
  }
  const reason = cleanMessage(message, file);
  return (exitCode === 1 || exitCode === 2) && reason !== '' ? { code: 'flow.invalid', params: { reason } } : refusal;
};

const runDraft = async <T>(
  exec: Exec,
  sub: 'validate' | 'preview' | 'save',
  body: FlowDraftBody | FlowSaveBody,
  schema: z.ZodType<T>,
): Promise<Opened<T>> =>
  withDraftFile(body.template, async (file) => {
    const extra = 'expect' in body ? ['--expect', body.expect] : [];
    const done = await whole(exec, 'cedarloom', ['flow', sub, file, ...extra, '--scope', body.scope, '--json'], schema);
    if (done.ok || done.refusal.code !== 'command.failed') return done;
    return { ok: false, refusal: classifyDraftFailure(sub, body.template, done.refusal, file) };
  });

/** Lists every flow template from `cedarloom flow list --json`; exit code 1 still returns the list when one entry is invalid. */
export const flowList = async (exec: Exec): Promise<Opened<FlowList>> => {
  const read = await document(exec, 'cedarloom', ['flow', 'list', '--json'], FlowList);
  if (!read.ok) return read;
  return read.value.exitCode === 0 || read.value.exitCode === 1
    ? { ok: true, value: read.value.data }
    : failed('cedarloom', ['flow', 'list', '--json'], read.value);
};

/** Lists skills, static scripts and model roles a flow template may name, from `cedarloom flow catalog --json`. */
export const flowCatalog = (exec: Exec): Promise<Opened<FlowCatalog>> =>
  whole(exec, 'cedarloom', ['flow', 'catalog', '--json'], FlowCatalog);

/** Reads a flow template and its resolved agent skills from `cedarloom flow show` and `flow resolve`. */
export const flowShow = async (exec: Exec, id: string): Promise<Opened<FlowShowResult>> => {
  const shown = await whole(exec, 'cedarloom', ['flow', 'show', id, '--json'], FlowShow);
  if (!shown.ok) {
    const message = shown.refusal.params['message'];
    if (shown.refusal.code === 'command.failed' && typeof message === 'string' && message.includes('not found')) {
      return { ok: false, refusal: { code: 'flow.unknown', params: { id } } };
    }
    return shown;
  }
  const resolved = await whole(exec, 'cedarloom', ['flow', 'resolve', id, '--json'], FlowResolve);
  if (!resolved.ok) return resolved;
  return { ok: true, value: { ...shown.value, resolvedSteps: resolved.value.steps } };
};

/** Validates a draft flow template through `cedarloom flow validate --json`. */
export const flowValidate = (exec: Exec, body: FlowDraftBody): Promise<Opened<FlowValidateResult>> =>
  runDraft(exec, 'validate', body, FlowValidateResult);

/** Previews a draft flow template against the saved file through `cedarloom flow preview --json`. */
export const flowPreview = (exec: Exec, body: FlowDraftBody): Promise<Opened<FlowPreviewResult>> =>
  runDraft(exec, 'preview', body, FlowPreviewResult);

/** Atomically saves a draft flow template through `cedarloom flow save --expect <planHash|none> --json`. */
export const flowSave = (exec: Exec, body: FlowSaveBody): Promise<Opened<FlowSaveResult>> =>
  runDraft(exec, 'save', body, FlowSaveResult);
