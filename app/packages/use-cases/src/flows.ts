import {
  EditableFlowId,
  FlowCatalog,
  type FlowDeleteBody,
  FlowDeleteResult,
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
import { document, failed, whole } from './command-output.ts';
import type { Exec } from './command-runner.ts';
import type { Opened } from './opened.ts';

// `cedarloom flow save` and `flow delete` print `<file>: planHash mismatch: <actual>, expected <expected>` (flows.mts) or
// `flow template planHash mismatch: expected <expected>, actual <actual>` (flow.mts).
const HASH_TOKEN = 'no template|none|null|[0-9a-f]{64}';
const CLI_MISMATCH = new RegExp(`planHash mismatch:\\s*(${HASH_TOKEN}),\\s*expected\\s+(${HASH_TOKEN})(?![0-9a-f])`);
const CORE_MISMATCH = new RegExp(
  `planHash mismatch:\\s*expected\\s+(${HASH_TOKEN}),\\s*actual\\s+(${HASH_TOKEN})(?![0-9a-f])`,
);

const SAID = 500;

const cleanMessage = (stderr: string): string => {
  const flat = stderr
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

// The step a `cedarloom flow` message names, as `steps[<n>]` or `step <id>`, when the template holds that step.
const namedStep = (reason: string, template: Record<string, unknown>): string | undefined => {
  const steps: unknown[] = Array.isArray(template['steps']) ? template['steps'] : [];
  const ids = steps.map((step) => {
    const id: unknown = typeof step === 'object' && step !== null ? Reflect.get(step, 'id') : undefined;
    return typeof id === 'string' ? id : undefined;
  });
  const index = /\bsteps\[(\d+)\]/.exec(reason)?.[1];
  if (index !== undefined) return ids[Number(index)];
  return [...reason.matchAll(/\bstep ([^\s:,()]+)/g)].map((m) => m[1]).find((id) => ids.includes(id));
};

const invalidOf = (reason: string, template: Record<string, unknown>): Refusal => {
  const step = namedStep(reason, template);
  return { code: 'flow.invalid', params: step === undefined ? { reason } : { reason, step } };
};

const DEFAULT_STEP_SKILL = 'workflow';
const classifyDraftFailure = (
  sub: 'validate' | 'preview' | 'save',
  template: Record<string, unknown>,
  refusal: Refusal,
  rawStderr: string,
): Refusal => {
  const { message, exitCode } = refusal.params;
  if (typeof message !== 'string' && rawStderr === '') return refusal;
  const full = rawStderr !== '' ? rawStderr : String(message ?? '');
  if (sub === 'save') {
    const conflict = mismatchOf(full, templateIdOf(template));
    if (conflict !== null) return conflict;
  }
  const reason = cleanMessage(full);
  return (exitCode === 1 || exitCode === 2) && reason !== '' ? invalidOf(reason, template) : refusal;
};

const runDraft = async <T>(
  exec: Exec,
  sub: 'validate' | 'preview' | 'save',
  body: FlowDraftBody | FlowSaveBody,
  schema: z.ZodType<T>,
): Promise<Opened<T>> => {
  const serialized = `${JSON.stringify(body.template, null, 2)}\n`;
  if (Buffer.byteLength(serialized, 'utf8') > MAX_FLOW_BYTES) {
    return { ok: false, refusal: { code: 'flow.size', params: { max: MAX_FLOW_BYTES } } };
  }
  let rawStderr = '';
  const extra = 'expect' in body ? ['--expect', body.expect] : [];
  const draftArgs = ['flow', sub, '-', ...extra, '--scope', body.scope, '--json'];
  const capture: Exec = async (command, args) => {
    const isDraft = args === draftArgs;
    const res = await exec(command, args, isDraft ? serialized : undefined);
    if (isDraft && res !== null) rawStderr = res.stderr;
    return res;
  };
  const done = await whole(capture, 'cedarloom', draftArgs, schema);
  if (done.ok || done.refusal.code !== 'command.failed') return done;
  return { ok: false, refusal: classifyDraftFailure(sub, body.template, done.refusal, rawStderr) };
};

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
      // An instruction step has no skill to resolve; a merge step without one runs the default.
      .filter((s) => s.kind === 'skill' || s.kind === 'merge')
      .map((s) => [s.id, typeof s['skill'] === 'string' ? s['skill'] : DEFAULT_STEP_SKILL]),
  );
  const files = new Map(instructionFiles(shown.template.steps));
  return (
    resolved.steps.every((r) => agents.get(r.step) === r.skill) &&
    resolved.instructions.every((r) => files.get(r.step) === r.file)
  );
};

// The objects of a document's list, anything else left out.
const records = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter((v): v is Record<string, unknown> => typeof v === 'object' && v !== null) : [];

// The instruction file each instruction step names, by its place as `cedarloom flow resolve` gives it: its id, under a parallel step
// <parallel>/<branch>/<id>.
const instructionFiles = (steps: readonly Record<string, unknown>[], prefix = ''): [string, string][] =>
  steps.flatMap((s) => {
    const own: [string, string][] =
      s['kind'] === 'instruction' && typeof s['file'] === 'string' ? [[`${prefix}${String(s['id'])}`, s['file']]] : [];
    const branches = records(s['branches']).flatMap((b) =>
      instructionFiles(records(b['steps']), `${prefix}${String(s['id'])}/${String(b['id'])}/`),
    );
    return [...own, ...branches];
  });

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
  if (!resolved.ok)
    return {
      ok: true,
      value: { ...shown.value, resolvedSteps: null, resolvedInstructions: null, resolveError: resolved.refusal },
    };
  const matches = matchesResolved(shown.value, resolved.value);
  const value = {
    ...shown.value,
    resolvedSteps: matches ? resolved.value.steps : null,
    resolvedInstructions: matches ? resolved.value.instructions : null,
  };
  return { ok: true, value: { ...value, resolveError: null } };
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

/** Deletes a user or project flow template through `cedarloom flow delete <id> --expect <planHash> --json`; a stale or
 * missing one is a `flow.conflict`, any other refusal of the template (a link, a builtin id) a `flow.invalid`. */
export const flowDelete = async (exec: Exec, body: FlowDeleteBody): Promise<Opened<FlowDeleteResult>> => {
  const done = await whole(
    exec,
    'cedarloom',
    ['flow', 'delete', body.id, '--expect', body.expect, '--scope', body.scope, '--json'],
    FlowDeleteResult,
  );
  if (done.ok || done.refusal.code !== 'command.failed') return done;
  const { message, exitCode } = done.refusal.params;
  if (typeof message !== 'string') return done;
  const conflict = mismatchOf(message, body.id);
  if (conflict !== null) return { ok: false, refusal: conflict };
  return exitCode === 1 || exitCode === 2
    ? { ok: false, refusal: { code: 'flow.invalid', params: { reason: message } } }
    : done;
};
