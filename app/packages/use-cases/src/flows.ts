import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  EditableFlowId,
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
const HASH_TOKEN = 'no template|none|null|[0-9a-f]{64}';
const CLI_MISMATCH = new RegExp(`planHash mismatch:\\s*(${HASH_TOKEN}),\\s*expected\\s+(${HASH_TOKEN})(?![0-9a-f])`);
const CORE_MISMATCH = new RegExp(
  `planHash mismatch:\\s*expected\\s+(${HASH_TOKEN}),\\s*actual\\s+(${HASH_TOKEN})(?![0-9a-f])`,
);

const SAID = 500;

const stripPaths = (text: string, tempFile: string, tempDir: string): string =>
  text.replaceAll(tempFile, 'draft.flow.json').replaceAll(tempDir, '<temp>');

const cleanMessage = (stderr: string, tempFile: string, tempDir: string): string => {
  const flat = stripPaths(stderr, tempFile, tempDir)
    .trim()
    .split(/\s*\n\s*/)
    .join(' ');
  return flat.length > SAID ? `${flat.slice(0, SAID)}…` : flat;
};

const templateIdOf = (template: Record<string, unknown>): string => {
  const parsed = EditableFlowId.safeParse(template['id']);
  return parsed.success ? parsed.data : 'draft';
};

const mismatchOf = (stderr: string, id: string): Refusal | null => {
  const cli = CLI_MISMATCH.exec(stderr);
  if (cli?.[1] !== undefined && cli[2] !== undefined) {
    return { code: 'flow.conflict', params: { id, actual: cli[1], expected: cli[2] } };
  }
  const core = CORE_MISMATCH.exec(stderr);
  if (core?.[1] !== undefined && core[2] !== undefined) {
    return { code: 'flow.conflict', params: { id, expected: core[1], actual: core[2] } };
  }
  return null;
};

const sanitizeRefusal = (refusal: Refusal, tempFile: string, tempDir: string): Refusal => {
  const next: Record<string, Refusal['params'][string]> = {};
  for (const [key, value] of Object.entries(refusal.params)) {
    next[key] = typeof value === 'string' ? stripPaths(value, tempFile, tempDir) : value;
  }
  return { code: refusal.code, params: next };
};

const DEFAULT_STEP_SKILL = 'workflow';

// Writes the draft template JSON to a private temp file outside any repository, runs `use`, and removes the folder.
const withDraftFile = async <T>(
  template: Record<string, unknown>,
  use: (file: string, dir: string) => Promise<Opened<T>>,
): Promise<Opened<T>> => {
  const serialized = `${JSON.stringify(template, null, 2)}\n`;
  if (Buffer.byteLength(serialized, 'utf8') > MAX_FLOW_BYTES) {
    return { ok: false, refusal: { code: 'flow.size', params: { max: MAX_FLOW_BYTES } } };
  }
  const created = await mkdtemp(join(tmpdir(), 'cedarloom-flow-'));
  try {
    const dir = await realpath(created);
    const file = join(dir, 'draft.flow.json');
    await writeFile(file, serialized, { encoding: 'utf8', mode: 0o600 });
    const done = await use(file, dir);
    return done.ok ? done : { ok: false, refusal: sanitizeRefusal(done.refusal, file, dir) };
  } finally {
    await rm(created, { recursive: true, force: true });
  }
};

const classifyDraftFailure = (
  sub: 'validate' | 'preview' | 'save',
  template: Record<string, unknown>,
  refusal: Refusal,
  where: { file: string; dir: string; rawStderr: string },
): Refusal => {
  const { message, exitCode } = refusal.params;
  if (typeof message !== 'string' && where.rawStderr === '') return refusal;
  const full = where.rawStderr !== '' ? where.rawStderr : String(message ?? '');
  if (sub === 'save') {
    const conflict = mismatchOf(full, templateIdOf(template));
    if (conflict !== null) return conflict;
  }
  const reason = cleanMessage(full, where.file, where.dir);
  return (exitCode === 1 || exitCode === 2) && reason !== '' ? { code: 'flow.invalid', params: { reason } } : refusal;
};

const runDraft = async <T>(
  exec: Exec,
  sub: 'validate' | 'preview' | 'save',
  body: FlowDraftBody | FlowSaveBody,
  schema: z.ZodType<T>,
): Promise<Opened<T>> =>
  withDraftFile(body.template, async (file, dir) => {
    let rawStderr = '';
    const capture: Exec = async (command, args) => {
      const res = await exec(command, args);
      if (res !== null) rawStderr = res.stderr;
      return res;
    };
    const extra = 'expect' in body ? ['--expect', body.expect] : [];
    const done = await whole(
      capture,
      'cedarloom',
      ['flow', sub, file, ...extra, '--scope', body.scope, '--json'],
      schema,
    );
    if (done.ok || done.refusal.code !== 'command.failed') return done;
    return { ok: false, refusal: classifyDraftFailure(sub, body.template, done.refusal, { file, dir, rawStderr }) };
  });

/** Lists every flow template from `cedarloom flow list --json`; exit code 1 still returns the list when one entry is invalid. */
export const flowList = async (exec: Exec): Promise<Opened<FlowList>> => {
  const read = await document(exec, 'cedarloom', ['flow', 'list', '--json'], FlowList);
  if (!read.ok) return read;
  const partial = read.value.exitCode === 1 && read.value.data.templates.some((entry) => 'error' in entry);
  return read.value.exitCode === 0 || partial
    ? { ok: true, value: read.value.data }
    : failed('cedarloom', ['flow', 'list', '--json'], read.value);
};

/** Lists skills, static scripts and model roles a flow template may name, from `cedarloom flow catalog --json`. */
export const flowCatalog = (exec: Exec): Promise<Opened<FlowCatalog>> =>
  whole(exec, 'cedarloom', ['flow', 'catalog', '--json'], FlowCatalog);

const matchesResolved = (shown: FlowShow, resolved: FlowResolve): boolean => {
  if (resolved.id !== shown.id) return false;
  const agents = new Map(
    shown.template.steps
      .filter((s) => s.kind === 'agent')
      .map((s) => [s.id, typeof s['skill'] === 'string' ? s['skill'] : DEFAULT_STEP_SKILL]),
  );
  return resolved.steps.every((r) => agents.get(r.step) === r.skill);
};

/** Reads a flow template and its resolved agent skills; a failed or mismatched resolve keeps the template editable. */
export const flowShow = async (exec: Exec, id: string): Promise<Opened<FlowShowResult>> => {
  const shown = await whole(exec, 'cedarloom', ['flow', 'show', id, '--json'], FlowShow);
  if (!shown.ok) {
    const message = shown.refusal.params['message'];
    if (
      shown.refusal.code === 'command.failed' &&
      typeof message === 'string' &&
      message.includes(`flow template ${id}: not found`)
    ) {
      return { ok: false, refusal: { code: 'flow.unknown', params: { id } } };
    }
    return shown;
  }
  const resolved = await whole(exec, 'cedarloom', ['flow', 'resolve', id, '--json'], FlowResolve);
  if (!resolved.ok) return { ok: true, value: { ...shown.value, resolvedSteps: null, resolveError: resolved.refusal } };
  const resolvedSteps = matchesResolved(shown.value, resolved.value) ? resolved.value.steps : null;
  return { ok: true, value: { ...shown.value, resolvedSteps, resolveError: null } };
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
