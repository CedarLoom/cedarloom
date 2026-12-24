import {
  FlowCatalog,
  FlowChainShow,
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
} from '@cedarloom/core';
import { z } from 'zod';
import { document, failed, whole } from './command-output.ts';
import type { Exec } from './command-runner.ts';
import type { Opened } from './opened.ts';

const DEFAULT_STEP_SKILL = 'workflow';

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
  const extra = 'expect' in body ? ['--expect', body.expect] : [];
  const draftArgs = ['flow', sub, '-', ...extra, '--scope', body.scope, '--json'];
  // The draft goes to this call alone, not to the version probe `whole` makes after a document of another shape.
  const withDraft: Exec = (command, args) => exec(command, args, args === draftArgs ? serialized : undefined);
  return whole(withDraft, 'cedarloom', draftArgs, schema);
};

/** Lists every flow template and chain from `cedarloom flow list --json`; exit code 1 still returns the list when one entry is invalid. */
export const flowList = async (exec: Exec): Promise<Opened<FlowList>> => {
  const read = await document(exec, 'cedarloom', ['flow', 'list', '--json'], FlowList);
  if (!read.ok) return read;
  const { templates, chains = [] } = read.value.data;
  const partial = read.value.exitCode === 1 && [...templates, ...chains].some((entry) => 'error' in entry);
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

// `cedarloom flow show` answers either kind, and each has its own read, which knows no flow of the other kind.
const shownFlow = (exec: Exec, id: string): Promise<Opened<FlowShow | FlowChainShow>> =>
  whole(exec, 'cedarloom', ['flow', 'show', id, '--json'], z.union([FlowShow, FlowChainShow]));
const unknownFlow = (id: string) => ({
  ok: false as const,
  refusal: { code: 'flow.unknown' as const, params: { id } },
});

/** Reads a flow template and its resolved agent skills; a failed or mismatched resolve keeps the template editable. */
export const flowShow = async (exec: Exec, id: string): Promise<Opened<FlowShowResult>> => {
  const read = await shownFlow(exec, id);
  if (!read.ok) return read;
  if ('chain' in read.value) return unknownFlow(id);
  const shown = read.value;
  const resolved = await whole(exec, 'cedarloom', ['flow', 'resolve', id, '--json'], FlowResolve);
  if (!resolved.ok)
    return {
      ok: true,
      value: { ...shown, resolvedSteps: null, resolvedInstructions: null, resolveError: resolved.refusal },
    };
  const matches = matchesResolved(shown, resolved.value);
  const value = {
    ...shown,
    resolvedSteps: matches ? resolved.value.steps : null,
    resolvedInstructions: matches ? resolved.value.instructions : null,
  };
  return { ok: true, value: { ...value, resolveError: null } };
};

/** Reads a flow chain, one that cannot run included, from `cedarloom flow show <id> --json`. */
export const flowChain = async (exec: Exec, id: string): Promise<Opened<FlowChainShow>> => {
  const read = await shownFlow(exec, id);
  if (!read.ok) return read;
  return 'chain' in read.value ? { ok: true, value: read.value } : unknownFlow(id);
};

/** Validates a draft flow template or chain through `cedarloom flow validate --json`. */
export const flowValidate = (exec: Exec, body: FlowDraftBody): Promise<Opened<FlowValidateResult>> =>
  runDraft(exec, 'validate', body, FlowValidateResult);

/** Previews a draft flow template against the saved file through `cedarloom flow preview --json`. */
export const flowPreview = (exec: Exec, body: FlowDraftBody): Promise<Opened<FlowPreviewResult>> =>
  runDraft(exec, 'preview', body, FlowPreviewResult);

/** Atomically saves a draft flow template or chain through `cedarloom flow save --expect <planHash|none> --json`. */
export const flowSave = (exec: Exec, body: FlowSaveBody): Promise<Opened<FlowSaveResult>> =>
  runDraft(exec, 'save', body, FlowSaveResult);

/** Deletes a user or project flow template, or a user's chain, through `cedarloom flow delete <id> --expect <planHash> --json`; a stale or
 * missing one is a `flow.conflict`, any other refusal of the template (a link, a builtin id) a `flow.invalid`. */
export const flowDelete = (exec: Exec, body: FlowDeleteBody): Promise<Opened<FlowDeleteResult>> =>
  whole(
    exec,
    'cedarloom',
    ['flow', 'delete', body.id, '--expect', body.expect, '--scope', body.scope, '--json'],
    FlowDeleteResult,
  );
