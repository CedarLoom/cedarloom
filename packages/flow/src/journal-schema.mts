// The checks of a journal event, on every write and every read.
import { TEMPLATE_ID, TRANSITION_OUTCOMES } from '@cedarloom/config/flow';
import { OVERRIDE_SOURCES, OVERRIDE_STEPS } from '@cedarloom/config/model-override';
import { FINDING_ID, isFindingList, isSurface, REVIEWER, VERDICT_VALUES as VERDICTS } from '@cedarloom/config/verdict';
import { REPO_NAME, TRACKER_KEY } from '@cedarloom/contracts/names';
import type { Account } from '@cedarloom/contracts/tracker-accounts';
import { TRIGGER_EVENTS } from '@cedarloom/contracts/trigger-events';
import { rankOf, type Risk, RISKS } from '@cedarloom/shared/ranks';
import { checkFiled, isPosInt, TRIGGER_NAME } from '@cedarloom/shared/run-files';
import {
  DISMISS_TYPES,
  FINDING_ANSWERS,
  GATE_DECISIONS,
  isStage,
  type JournalEvent,
  MAX_ANSWER,
  PROPOSAL_ORIGINS,
  STAGES,
  STEP_OUTCOMES,
  TASK_KINDS,
  TASK_OUTCOMES,
  type TaskIndexEvent,
  WAIT_CAUSES,
  WORKER_FAILURES,
} from './journal-records.mts';

export const MAX_ARTIFACT_BYTES = 5 * 1024 * 1024;

const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
// The key of the event a flow trigger fired on: printable ASCII without a space.
export const DEDUP_KEY = /^[\x21-\x7e]{1,256}$/;
// The deepest a chain of runs started by run.ended goes.
export const MAX_CHAIN_DEPTH = 3;
const SAFE_BASENAME = /^[A-Za-z0-9._-]{1,128}$/;
const HASH_HEX = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const isPlanHash = (v: unknown): v is string => typeof v === 'string' && SHA256_HEX.test(v);
const PROPOSAL_ID = /^[a-f0-9]{12}$/;
const TASK_KEY_RE = /^([^#\s]+)#([1-9]\d*)$/;
const ISO_TS = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(?:Z|([+-])(\d{2}):(\d{2}))$/;

export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const isNonEmptyString = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

export const isNonNegInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const isFindingId = (v: unknown): v is string => typeof v === 'string' && FINDING_ID.test(v);
const isRisk = (v: unknown): v is Risk => typeof v === 'string' && (RISKS as readonly string[]).includes(v);
export const isSafeBasename = (s: unknown): s is string => typeof s === 'string' && SAFE_BASENAME.test(s) && s !== '.' && s !== '..';
// An artifact's id follows a run id's pattern, which the app's artifact query takes.
export const isArtifactId = (s: unknown): s is string => typeof s === 'string' && RUN_ID.test(s);

// Strict ISO-8601 timestamp check rejecting calendar rollovers (e.g. 2026-02-30) and 24:00:00 rollover.
export function isValidIsoTimestamp(s: unknown): s is string {
  if (typeof s !== 'string') return false;
  const m = ISO_TS.exec(s);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = Number(m[6]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  if (hour > 23 || minute > 59 || second > 59) return false;
  if (m[8] !== undefined) {
    const tzHour = Number(m[9]);
    const tzMinute = Number(m[10]);
    if (tzHour > 23 || tzMinute > 59) return false;
  }
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return false;
  return Number.isFinite(Date.parse(s));
}

export function validateRunId(runId: string): string {
  if (typeof runId !== 'string' || !RUN_ID.test(runId) || runId === '.' || runId === '..') {
    throw new Error(`invalid runId: ${String(runId)}`);
  }
  return runId;
}

function normalizeTaskKey(key: string): string {
  if (typeof key !== 'string') throw new Error('taskKey must be a string');
  const trimmed = key.trim();
  const m = TASK_KEY_RE.exec(trimmed);
  // A repository, or an outside tracker's path or key (providers.issueMap), as a tracker's issue is its task.
  if (!m || !TRACKER_KEY.test(m[1] ?? '') || !isPosInt(Number(m[2]))) {
    throw new Error(`invalid taskKey: ${key}`);
  }
  return `${(m[1] ?? '').toLowerCase()}#${Number(m[2])}`;
}

export function normalizeTaskKeys(keys: unknown, label: string): string[] {
  if (!Array.isArray(keys)) throw new Error(`${label} must be an array of owner/repo#number`);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of keys) {
    const norm = normalizeTaskKey(raw as string);
    if (!seen.has(norm)) {
      seen.add(norm);
      out.push(norm);
    }
  }
  return out;
}

const REASON_CLASSES = ['no result', 'job folder gone', 'refused', 'rerun', 'github 5xx', 'branch moved', 'gate floor', 'merge queue', 'fixed elsewhere', 'conflict', 'checks red', 'out of time', 'cap', 'stopped', 'other'] as const;

function validateTaskIndexEvent(v: unknown): TaskIndexEvent {
  if (!isObject(v)) throw new Error('taskEvent must be an object');
  if (!isValidIsoTimestamp(v['at'])) throw new Error('taskEvent.at must be a valid ISO timestamp');
  if (typeof v['repo'] !== 'string' || !REPO_NAME.test(v['repo'])) throw new Error('taskEvent.repo must be owner/repo');
  if (v['issue'] !== null && !isPosInt(v['issue'])) throw new Error('taskEvent.issue must be a positive integer or null');
  if (v['pr'] !== null && !isPosInt(v['pr'])) throw new Error('taskEvent.pr must be a positive integer or null');
  const kind = v['event'];
  if (kind === 'queued' || kind === 'claimed') return v as TaskIndexEvent;
  if (kind === 'ended') {
    if (!isNonEmptyString(v['job'])) throw new Error('taskEvent.job must be non-empty');
    if (typeof v['kind'] !== 'string' || !(TASK_KINDS as readonly string[]).includes(v['kind'])) throw new Error('taskEvent.kind is invalid');
    if (!isValidIsoTimestamp(v['start'])) throw new Error('taskEvent.start must be a valid ISO timestamp');
    if (v['exitAt'] !== null && !isValidIsoTimestamp(v['exitAt'])) throw new Error('taskEvent.exitAt must be a valid ISO timestamp or null');
    if (typeof v['active'] !== 'number' || !Number.isFinite(v['active']) || v['active'] < 0) throw new Error('taskEvent.active must be a non-negative number');
    const waits = v['waits'];
    if (!isObject(waits) || !WAIT_CAUSES.every((c) => typeof waits[c] === 'number' && Number.isFinite(waits[c]) && waits[c] >= 0)) {
      throw new Error('taskEvent.waits must hold non-negative numbers per wait cause');
    }
    if (!Array.isArray(v['ownerWaits']) || !v['ownerWaits'].every((w) => isObject(w) && isValidIsoTimestamp(w['from']) && isValidIsoTimestamp(w['to']))) {
      throw new Error('taskEvent.ownerWaits must be an array of { from, to } ISO intervals');
    }
    if (v['outcome'] !== null && (typeof v['outcome'] !== 'string' || !(TASK_OUTCOMES as readonly string[]).includes(v['outcome']))) {
      throw new Error('taskEvent.outcome is invalid');
    }
    if (!isNonEmptyString(v['sessionProvider'])) throw new Error('taskEvent.sessionProvider must be non-empty');
    if (v['agent'] !== null && typeof v['agent'] !== 'string') throw new Error('taskEvent.agent must be string or null');
    if (v['model'] !== null && typeof v['model'] !== 'string') throw new Error('taskEvent.model must be string or null');
    if (v['effort'] !== null && typeof v['effort'] !== 'string') throw new Error('taskEvent.effort must be string or null');
    if (v['tokens'] !== 'unreadable') {
      if (
        !Array.isArray(v['tokens']) ||
        !v['tokens'].every(
          (t) =>
            isObject(t) &&
            typeof t['agent'] === 'string' &&
            typeof t['model'] === 'string' &&
            (t['account'] === null || typeof t['account'] === 'string') &&
            typeof t['subagent'] === 'boolean' &&
            (t['subagent_type'] === undefined || typeof t['subagent_type'] === 'string') &&
            typeof t['reviewer'] === 'boolean' &&
            isNonNegInt(t['input_tokens']) &&
            isNonNegInt(t['output_tokens']) &&
            isNonNegInt(t['cache_creation_input_tokens']) &&
            isNonNegInt(t['cache_read_input_tokens']),
        )
      ) {
        throw new Error('taskEvent.tokens must be valid Tokens[] or unreadable');
      }
    }
    if (v['sessions'] !== 'unreadable' && (!Array.isArray(v['sessions']) || !v['sessions'].every((s) => typeof s === 'string'))) {
      throw new Error('taskEvent.sessions must be string[] or unreadable');
    }
    if (v['calls'] !== null && v['calls'] !== 'unreadable') {
      const c = v['calls'];
      if (!isObject(c) || !isNonNegInt(c['failed']) || !isNonNegInt(c['repeated'])) {
        throw new Error('taskEvent.calls must be { failed, repeated }, null, or unreadable');
      }
    }
    if (v['first'] !== undefined && !isNonEmptyString(v['first'])) throw new Error('taskEvent.first must be a non-empty string');
    if (v['overridden'] !== undefined && v['overridden'] !== true) throw new Error('taskEvent.overridden must be true');
    if (v['waitedOut'] !== undefined && v['waitedOut'] !== true) throw new Error('taskEvent.waitedOut must be true');
    if (v['modelMismatch'] !== undefined && v['modelMismatch'] !== true) throw new Error('taskEvent.modelMismatch must be true');
    if (v['maxGap'] !== undefined && (typeof v['maxGap'] !== 'number' || !Number.isFinite(v['maxGap']) || v['maxGap'] < 0)) {
      throw new Error('taskEvent.maxGap must be a non-negative number');
    }
    if (v['reason'] !== undefined) {
      const r = v['reason'];
      if (!isObject(r) || typeof r['class'] !== 'string' || !(REASON_CLASSES as readonly string[]).includes(r['class']) || typeof r['text'] !== 'string') {
        throw new Error('taskEvent.reason must be { class, text }');
      }
    }
    if (v['version'] !== undefined && typeof v['version'] !== 'string') throw new Error('taskEvent.version must be a string');
    if (v['tracker'] !== undefined && !isNonEmptyString(v['tracker'])) throw new Error('taskEvent.tracker must be a non-empty string');
    return v as TaskIndexEvent;
  }
  if (kind === 'closed') {
    if (v['state'] !== 'merged' && v['state'] !== 'closed') throw new Error('taskEvent.state must be merged or closed');
    if (!isValidIsoTimestamp(v['pushed']) || !isValidIsoTimestamp(v['opened'])) throw new Error('taskEvent.pushed/opened must be valid ISO timestamps');
    if (
      !Array.isArray(v['ci']) ||
      !v['ci'].every((c) => isObject(c) && isValidIsoTimestamp(c['start']) && isValidIsoTimestamp(c['end']) && (c['result'] === 'red' || c['result'] === 'green'))
    ) {
      throw new Error('taskEvent.ci must be an array of { start, end, result }');
    }
    if (
      !Array.isArray(v['reviews']) ||
      !v['reviews'].every(
        (r) =>
          isObject(r) &&
          isValidIsoTimestamp(r['start']) &&
          isValidIsoTimestamp(r['end']) &&
          isObject(r['findings']) &&
          isNonNegInt(r['findings']['blocking']) &&
          isNonNegInt(r['findings']['important']) &&
          isNonNegInt(r['findings']['minor']),
      )
    ) {
      throw new Error('taskEvent.reviews must be an array of { start, end, findings }');
    }
    if (!isNonNegInt(v['questions'])) throw new Error('taskEvent.questions must be a non-negative integer');
    if (
      !Array.isArray(v['owner']) ||
      !v['owner'].every((s) => isObject(s) && isValidIsoTimestamp(s['start']) && (s['end'] === null || isValidIsoTimestamp(s['end'])))
    ) {
      throw new Error('taskEvent.owner must be an array of { start, end } spans');
    }
    if (v['mergeCommit'] !== undefined && v['mergeCommit'] !== null && !isNonEmptyString(v['mergeCommit'])) {
      throw new Error('taskEvent.mergeCommit must be a non-empty string or null');
    }
    if (v['bots'] !== undefined && (!Array.isArray(v['bots']) || !v['bots'].every((b) => isObject(b) && isNonEmptyString(b['bot']) && typeof b['addressed'] === 'boolean'))) {
      throw new Error('taskEvent.bots must be an array of { bot, addressed }');
    }
    return v as TaskIndexEvent;
  }
  if (kind === 'reverted') {
    if (!isNonEmptyString(v['merge']) || !isNonEmptyString(v['commit'])) throw new Error('taskEvent.merge/commit must be non-empty');
    return v as TaskIndexEvent;
  }
  throw new Error(`unknown taskEvent.event: ${String(kind)}`);
}

// The longest handback summary a claim.released event holds.
export const MAX_SUMMARY = 2000;
// Throws unless value is a handback summary or a worker step's summary: text of at most MAX_SUMMARY characters with no control character but newline and tab.
export function checkSummary(value: unknown): void {
  if (typeof value !== 'string' || value.length > MAX_SUMMARY || /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/.test(value)) {
    throw new Error(`summary must be text of at most ${MAX_SUMMARY} characters, without control characters but newline and tab`);
  }
}

// A step event's place (StepPlace): branchPath a non-empty list of non-empty strings, target a non-negative safe integer.
function checkPlace(raw: Record<string, unknown>, name: string): void {
  const path = raw['branchPath'];
  if (path !== undefined && (!Array.isArray(path) || !path.length || !path.every(isNonEmptyString))) throw new Error(`${name}.branchPath must be a non-empty list of non-empty strings`);
  if (raw['target'] !== undefined && !isNonNegInt(raw['target'])) throw new Error(`${name}.target must be a non-negative safe integer`);
}

// A run.started.models value: per step role { candidates (each { agent, model, effort? }), from, by?, asked (texts) }, and ignored
// ({ what, why } each); short strings without a control character, as a brief and the app show them.
const TEXT = /^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,300}$/u;
function checkModels(models: unknown): void {
  const bad = (why: string) => new Error(`run.started.models${why}`);
  if (typeof models !== 'object' || models === null || Array.isArray(models)) throw bad(' must be an object');
  const m = models as Record<string, unknown>;
  for (const key of Object.keys(m)) if (key !== 'ignored' && !(OVERRIDE_STEPS as readonly string[]).includes(key)) throw bad(` has an unknown key ${key}`);
  const texts = (v: unknown) => Array.isArray(v) && v.length > 0 && v.every((t) => typeof t === 'string' && TEXT.test(t));
  for (const step of OVERRIDE_STEPS) {
    const s = m[step] as Record<string, unknown> | undefined;
    if (s === undefined) continue;
    const candidates = s['candidates'];
    if (!Array.isArray(candidates) || !candidates.length || !candidates.every((c) => typeof c === 'object' && c !== null && TEXT.test(String((c as Record<string, unknown>)['agent'] ?? '')) && TEXT.test(String((c as Record<string, unknown>)['model'] ?? '')) && ((c as Record<string, unknown>)['effort'] === undefined || TEXT.test(String((c as Record<string, unknown>)['effort']))))) throw bad(`.${step}.candidates must be a non-empty list of { agent, model, effort? }`);
    if (!(OVERRIDE_SOURCES as readonly string[]).includes(s['from'] as string)) throw bad(`.${step}.from must be one of ${OVERRIDE_SOURCES.join(', ')}`);
    if (s['by'] !== undefined && !(typeof s['by'] === 'string' && TEXT.test(s['by']))) throw bad(`.${step}.by must be a login`);
    if (!texts(s['asked'])) throw bad(`.${step}.asked must be a non-empty list of texts`);
  }
  const ignored = m['ignored'];
  if (ignored !== undefined && !(Array.isArray(ignored) && ignored.every((i) => typeof i === 'object' && i !== null && texts([(i as Record<string, unknown>)['what']]) && texts([(i as Record<string, unknown>)['why']])))) throw bad('.ignored must be a list of { what, why }');
}

function checkOptionalString(obj: Record<string, unknown>, key: string, nonEmpty = false): void {
  const val = obj[key];
  if (val === undefined) return;
  if (typeof val !== 'string' || (nonEmpty && val.trim().length === 0)) {
    throw new Error(`${key} must be a${nonEmpty ? ' non-empty' : ''} string`);
  }
}

// Whether v is an account at a code host: short texts without a control character, as the history prints them.
export const isAccount = (v: unknown): v is Account => isObject(v) && ['host', 'id', 'login'].every((k) => typeof v[k] === 'string' && TEXT.test(v[k]));
// Whether v is a computer's id.
export const isComputer = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v);
// An event's Byline.
function checkByline(raw: Record<string, unknown>, name: string): void {
  if (raw['account'] !== undefined && !isAccount(raw['account'])) throw new Error(`${name}.account must hold host, id and login`);
  if (raw['computer'] !== undefined && !isComputer(raw['computer'])) throw new Error(`${name}.computer must be a computer's id`);
}

// Validates a complete stored JournalEvent (envelope + variant payload) on both append and read.
export function validateJournalEvent(raw: unknown): JournalEvent {
  if (!isObject(raw)) throw new Error('journal event must be a JSON object');
  if (!isPosInt(raw['seq'])) throw new Error('seq must be a positive safe integer');
  if (!isValidIsoTimestamp(raw['at'])) throw new Error('at must be a valid ISO-8601 timestamp');
  const event = raw['event'];
  if (typeof event !== 'string') throw new Error('event must be a string');

  switch (event) {
    case 'run.started': {
      if (typeof raw['repo'] !== 'string' || !REPO_NAME.test(raw['repo'])) throw new Error('run.started.repo must be owner/repo');
      if (!isNonEmptyString(raw['template'])) throw new Error('run.started.template must be non-empty');
      if (raw['risk'] !== null && !isRisk(raw['risk'])) throw new Error(`run.started.risk must be ${RISKS.join(', ')} or null`);
      if (raw['issue'] !== undefined && raw['issue'] !== null && !isPosInt(raw['issue'])) throw new Error('run.started.issue must be a positive integer or null');
      if (raw['pr'] !== undefined && raw['pr'] !== null && !isPosInt(raw['pr'])) throw new Error('run.started.pr must be a positive integer or null');
      const taskKeys = raw['taskKeys'] !== undefined ? normalizeTaskKeys(raw['taskKeys'], 'run.started.taskKeys') : undefined;
      for (const k of ['branch', 'jobId', 'agent', 'model', 'effort', 'sessionProvider']) checkOptionalString(raw, k);
      if (raw['tracker'] !== undefined && (typeof raw['tracker'] !== 'string' || !TRACKER_KEY.test(raw['tracker']) || raw['issue'] === undefined || raw['issue'] === null)) throw new Error('run.started.tracker must be a tracker key, with an issue');
      if (raw['key'] !== undefined && (raw['key'] !== true || raw['tracker'] === undefined)) throw new Error('run.started.key must be true, with a tracker');
      if (raw['queued'] !== undefined && (raw['queued'] !== true || raw['issue'] === undefined || raw['issue'] === null)) throw new Error('run.started.queued must be true, with an issue');
      if (raw['retry'] !== undefined && (raw['retry'] !== true || raw['issue'] === undefined || raw['issue'] === null)) throw new Error('run.started.retry must be true, with an issue');
      const group = raw['batch'];
      const others = isObject(group) ? group['issues'] : undefined;
      if (group !== undefined && !(isObject(group) && isPosInt(group['hardFiles']) && isPosInt(raw['issue']) && Array.isArray(others) && others.length >= 1 && others.every(isPosInt) && new Set([...others, raw['issue']]).size === others.length + 1)) throw new Error('run.started.batch must list issues other than the run\'s issue, with a hardFiles of a positive integer');
      if (raw['trigger'] !== undefined && (typeof raw['trigger'] !== 'string' || !TRIGGER_NAME.test(raw['trigger']))) throw new Error('run.started.trigger must be a trigger name');
      if (raw['dedupKey'] !== undefined && (typeof raw['dedupKey'] !== 'string' || !DEDUP_KEY.test(raw['dedupKey']))) throw new Error('run.started.dedupKey must be 1 to 256 printable ASCII characters without a space');
      if ((raw['trigger'] === undefined) !== (raw['dedupKey'] === undefined)) throw new Error('run.started.trigger and run.started.dedupKey go together');
      if (raw['triggerEvent'] !== undefined && (raw['trigger'] === undefined || typeof raw['triggerEvent'] !== 'string' || !Object.hasOwn(TRIGGER_EVENTS, raw['triggerEvent']))) throw new Error('run.started.triggerEvent must be a trigger event, with a trigger');
      if (raw['parentRunId'] !== undefined && (typeof raw['parentRunId'] !== 'string' || !RUN_ID.test(raw['parentRunId']))) throw new Error('run.started.parentRunId must be a run id');
      const depth = raw['chainDepth'];
      if (depth !== undefined && !(isNonNegInt(depth) && depth <= MAX_CHAIN_DEPTH)) throw new Error(`run.started.chainDepth must be an integer from 0 to ${MAX_CHAIN_DEPTH}`);
      if ((raw['parentRunId'] !== undefined) !== ((depth ?? 0) > 0)) throw new Error('run.started.parentRunId goes with a chainDepth of 1 or more, and only with one');
      if (raw['chainOf'] !== undefined && (typeof raw['chainOf'] !== 'string' || !TEMPLATE_ID.test(raw['chainOf']))) throw new Error('run.started.chainOf must be a flow id');
      const next = raw['next'];
      if (next !== undefined && !(Array.isArray(next) && next.length >= 1 && next.length <= 2 && next.every((t) => typeof t === 'string' && TEMPLATE_ID.test(t)))) throw new Error('run.started.next must list 1 or 2 flow ids');
      if ((next !== undefined) && raw['chainOf'] === undefined) throw new Error('run.started.next goes with chainOf');
      if (raw['planHash'] !== undefined && !isPlanHash(raw['planHash'])) throw new Error('run.started.planHash must be 64 lowercase hex characters');
      checkOptionalString(raw, 'entry', true);
      if (raw['models'] !== undefined) checkModels(raw['models']);
      return (taskKeys !== undefined ? { ...raw, taskKeys } : raw) as JournalEvent;
    }
    case 'step.started': {
      if (!isNonEmptyString(raw['step'])) throw new Error('step.started.step must be non-empty');
      if (!isNonEmptyString(raw['kind'])) throw new Error('step.started.kind must be non-empty');
      for (const k of ['agent', 'model', 'effort', 'skill']) checkOptionalString(raw, k);
      if (raw['round'] !== undefined && !isPosInt(raw['round'])) throw new Error('step.started.round must be a positive integer');
      checkPlace(raw, 'step.started');
      return raw as JournalEvent;
    }
    case 'step.ended': {
      if (!isNonEmptyString(raw['step'])) throw new Error('step.ended.step must be non-empty');
      if (typeof raw['outcome'] !== 'string' || !(STEP_OUTCOMES as readonly string[]).includes(raw['outcome'])) {
        throw new Error('step.ended.outcome is invalid');
      }
      if (raw['transition'] !== undefined) {
        if (typeof raw['transition'] !== 'string' || !(TRANSITION_OUTCOMES as readonly string[]).includes(raw['transition'])) throw new Error('step.ended.transition is invalid');
        // A step stopped did not run to an end: a resumed run must run it. One skipped by its when passed the run on by ok.
        if (raw['outcome'] === 'stopped' || (raw['outcome'] === 'skipped' && raw['transition'] !== 'ok')) throw new Error('step.ended.transition goes only with the outcome ok or failed, or ok with skipped');
      }
      checkOptionalString(raw, 'reason');
      if (raw['durationMs'] !== undefined && (typeof raw['durationMs'] !== 'number' || !Number.isFinite(raw['durationMs']) || raw['durationMs'] < 0)) {
        throw new Error('step.ended.durationMs must be a non-negative finite number');
      }
      if (raw['selectedIndex'] !== undefined && (!isNonNegInt(raw['selectedIndex']) || raw['transition'] === undefined)) throw new Error('step.ended.selectedIndex must be a non-negative safe integer, with a transition');
      if (raw['failure'] !== undefined && (!(WORKER_FAILURES as readonly unknown[]).includes(raw['failure']) || raw['transition'] !== 'fail')) throw new Error(`step.ended.failure must be one of ${WORKER_FAILURES.join(', ')}, with transition fail`);
      if (raw['textRefused'] !== undefined && (raw['textRefused'] !== true || raw['outcome'] !== 'failed' || raw['transition'] !== undefined)) throw new Error('step.ended.textRefused must be true, with the outcome failed and no transition');
      if (raw['summary'] !== undefined) checkSummary(raw['summary']);
      if (raw['filed'] !== undefined) checkFiled(raw['filed']);
      checkPlace(raw, 'step.ended');
      return raw as JournalEvent;
    }
    case 'claim.acquired': {
      if (!isNonEmptyString(raw['holder'])) throw new Error('claim.acquired.holder must be non-empty');
      if (!isPosInt(raw['generation'])) throw new Error('claim.acquired.generation must be a positive safe integer');
      const taskKeys = raw['taskKeys'] !== undefined ? normalizeTaskKeys(raw['taskKeys'], 'claim.acquired.taskKeys') : undefined;
      checkOptionalString(raw, 'reason');
      checkByline(raw, event);
      return (taskKeys !== undefined ? { ...raw, taskKeys } : raw) as JournalEvent;
    }
    case 'claim.taken': {
      if (!isPosInt(raw['generation'])) throw new Error('claim.taken.generation must be a positive safe integer');
      return raw as JournalEvent;
    }
    case 'claim.released': {
      if (!isPosInt(raw['generation'])) throw new Error('claim.released.generation must be a positive safe integer');
      checkOptionalString(raw, 'holder', true);
      checkOptionalString(raw, 'reason');
      if (raw['summary'] !== undefined) checkSummary(raw['summary']);
      checkByline(raw, event);
      if (raw['stage'] !== undefined && !isStage(raw['stage'])) throw new Error(`claim.released.stage must be one of ${STAGES.join(', ')}`);
      return raw as JournalEvent;
    }
    case 'artifact.recorded': {
      if (!isArtifactId(raw['id'])) throw new Error('artifact.recorded.id must be a letter or digit, then at most 127 letters, digits, ".", "_" or "-"');
      if (!isSafeBasename(raw['name'])) throw new Error('artifact.recorded.name must be a safe basename');
      if (!isNonEmptyString(raw['kind'])) throw new Error('artifact.recorded.kind must be non-empty');
      if (typeof raw['sha256'] !== 'string' || !SHA256_HEX.test(raw['sha256'])) throw new Error('artifact.recorded.sha256 must be 64 lowercase hex');
      if (!isNonNegInt(raw['bytes']) || raw['bytes'] > MAX_ARTIFACT_BYTES) throw new Error(`artifact.recorded.bytes must be 0..${MAX_ARTIFACT_BYTES}`);
      const expectedPath = `artifacts/${raw['sha256']}-${raw['name']}`;
      if (raw['path'] !== expectedPath) throw new Error(`artifact.recorded.path must equal ${expectedPath}`);
      checkOptionalString(raw, 'step', true);
      return raw as JournalEvent;
    }
    case 'verdict.recorded': {
      if (!isNonEmptyString(raw['step'])) throw new Error('verdict.recorded.step must be non-empty');
      checkPlace(raw, 'verdict.recorded');
      if (!isNonEmptyString(raw['reviewer'])) throw new Error('verdict.recorded.reviewer must be non-empty');
      if (typeof raw['verdict'] !== 'string' || !(VERDICTS as readonly string[]).includes(raw['verdict'])) throw new Error('verdict.recorded.verdict is invalid');
      if (raw['verdict'] === 'needs-human' ? typeof raw['reason'] !== 'string' || !REVIEWER.test(raw['reason']) : raw['reason'] !== undefined) throw new Error('verdict.recorded.reason is invalid');
      if (typeof raw['treeSha'] !== 'string' || !HASH_HEX.test(raw['treeSha'])) throw new Error('verdict.recorded.treeSha must be 40 or 64 hex');
      if (typeof raw['baseSha'] !== 'string' || !HASH_HEX.test(raw['baseSha'])) throw new Error('verdict.recorded.baseSha must be 40 or 64 hex');
      if (raw['headSha'] !== undefined && (typeof raw['headSha'] !== 'string' || !HASH_HEX.test(raw['headSha']))) throw new Error('verdict.recorded.headSha must be 40 or 64 hex');
      if (!isNonEmptyString(raw['ruleHash'])) throw new Error('verdict.recorded.ruleHash must be non-empty');
      checkOptionalString(raw, 'vendor', true);
      checkOptionalString(raw, 'artifactId', true);
      if (raw['durationMs'] !== undefined && !isNonNegInt(raw['durationMs'])) throw new Error('verdict.recorded.durationMs must be a non-negative integer');
      for (const key of ['findings', 'raised']) {
        const f = raw[key];
        if (f !== undefined && (!isObject(f) || !isNonNegInt(f['blocking']) || !isNonNegInt(f['important']) || !isNonNegInt(f['minor']))) {
          throw new Error(`verdict.recorded.${key} must hold non-negative integer blocking, important, minor`);
        }
      }
      if (raw['items'] !== undefined && !isFindingList(raw['items'])) throw new Error('verdict.recorded.items is no list of findings');
      if (raw['cut'] !== undefined && !isNonNegInt(raw['cut'])) throw new Error('verdict.recorded.cut must be a non-negative integer');
      if (raw['surface'] !== undefined && !isSurface(raw['surface'])) throw new Error('verdict.recorded.surface is no list of files');
      return raw as JournalEvent;
    }
    case 'gate.opened': {
      if (!isNonEmptyString(raw['gateId'])) throw new Error('gate.opened.gateId must be non-empty');
      if (!isNonEmptyString(raw['kind'])) throw new Error('gate.opened.kind must be non-empty');
      if (typeof raw['headSha'] !== 'string' || !HASH_HEX.test(raw['headSha'])) throw new Error('gate.opened.headSha must be 40 or 64 hex');
      checkOptionalString(raw, 'summary');
      checkOptionalString(raw, 'step', true);
      return raw as JournalEvent;
    }
    case 'gate.resolved': {
      if (!isNonEmptyString(raw['gateId'])) throw new Error('gate.resolved.gateId must be non-empty');
      if (typeof raw['decision'] !== 'string' || !(GATE_DECISIONS as readonly string[]).includes(raw['decision'])) throw new Error('gate.resolved.decision is invalid');
      if (!isNonEmptyString(raw['actor'])) throw new Error('gate.resolved.actor must be non-empty');
      if (raw['authenticated'] !== true) throw new Error('gate.resolved.authenticated must be true');
      if (typeof raw['headSha'] !== 'string' || !HASH_HEX.test(raw['headSha'])) throw new Error('gate.resolved.headSha must be 40 or 64 hex');
      checkOptionalString(raw, 'reason');
      checkByline(raw, event);
      return raw as JournalEvent;
    }
    case 'question.asked': {
      if (!isNonEmptyString(raw['questionId'])) throw new Error('question.asked.questionId must be non-empty');
      if (!isNonEmptyString(raw['prompt'])) throw new Error('question.asked.prompt must be non-empty');
      if (raw['options'] !== undefined && (!Array.isArray(raw['options']) || !raw['options'].every((o) => typeof o === 'string'))) {
        throw new Error('question.asked.options must be string[]');
      }
      checkOptionalString(raw, 'step', true);
      return raw as JournalEvent;
    }
    case 'question.answered': {
      if (!isNonEmptyString(raw['questionId'])) throw new Error('question.answered.questionId must be non-empty');
      if (!isNonEmptyString(raw['answer'])) throw new Error('question.answered.answer must be non-empty');
      checkOptionalString(raw, 'actor', true);
      checkOptionalString(raw, 'text');
      checkByline(raw, event);
      return raw as JournalEvent;
    }
    case 'proposal.created': {
      if (typeof raw['id'] !== 'string' || !PROPOSAL_ID.test(raw['id'])) throw new Error('proposal.created.id must be 12 lowercase hex');
      if (typeof raw['fingerprint'] !== 'string' || !SHA256_HEX.test(raw['fingerprint'])) throw new Error('proposal.created.fingerprint must be 64 lowercase hex');
      if (typeof raw['origin'] !== 'string' || !(PROPOSAL_ORIGINS as readonly string[]).includes(raw['origin'])) throw new Error('proposal.created.origin is invalid');
      if (typeof raw['repo'] !== 'string' || !REPO_NAME.test(raw['repo'])) throw new Error('proposal.created.repo must be owner/repo');
      if (!isNonEmptyString(raw['key'])) throw new Error('proposal.created.key must be non-empty');
      for (const k of ['title', 'why', 'impact', 'evidence', 'body']) {
        if (typeof raw[k] !== 'string') throw new Error(`proposal.created.${k} must be a string`);
      }
      if (typeof raw['removal'] !== 'boolean') throw new Error('proposal.created.removal must be boolean');
      if (raw['issues'] !== undefined) {
        const issues = raw['issues'];
        if (!Array.isArray(issues) || !issues.every(isPosInt) || new Set(issues).size !== issues.length) {
          throw new Error('proposal.created.issues must be distinct positive integers');
        }
      }
      if (raw['recurrenceOf'] !== undefined && (typeof raw['recurrenceOf'] !== 'string' || !PROPOSAL_ID.test(raw['recurrenceOf']))) throw new Error('proposal.created.recurrenceOf must be 12 lowercase hex');
      return raw as JournalEvent;
    }
    case 'proposal.filed': {
      if (typeof raw['id'] !== 'string' || !PROPOSAL_ID.test(raw['id'])) throw new Error('proposal.filed.id must be 12 lowercase hex');
      if (typeof raw['fingerprint'] !== 'string' || !SHA256_HEX.test(raw['fingerprint'])) throw new Error('proposal.filed.fingerprint must be 64 lowercase hex');
      if (typeof raw['repo'] !== 'string' || !REPO_NAME.test(raw['repo'])) throw new Error('proposal.filed.repo must be owner/repo');
      if (raw['issue'] !== null && !isPosInt(raw['issue'])) throw new Error('proposal.filed.issue must be a positive integer or null');
      if (!isNonEmptyString(raw['url'])) throw new Error('proposal.filed.url must be non-empty');
      return raw as JournalEvent;
    }
    case 'proposal.dismissed':
    case 'proposal.undismissed': {
      if (typeof raw['id'] !== 'string' || !PROPOSAL_ID.test(raw['id'])) throw new Error(`${event}.id must be 12 lowercase hex`);
      if (typeof raw['fingerprint'] !== 'string' || !SHA256_HEX.test(raw['fingerprint'])) throw new Error(`${event}.fingerprint must be 64 lowercase hex`);
      checkOptionalString(raw, 'reason');
      if (event === 'proposal.dismissed' && raw['type'] !== undefined && !(DISMISS_TYPES as readonly unknown[]).includes(raw['type'])) throw new Error(`proposal.dismissed.type must be one of ${DISMISS_TYPES.join(', ')}`);
      return raw as JournalEvent;
    }
    case 'proposal.linked': {
      if (typeof raw['id'] !== 'string' || !PROPOSAL_ID.test(raw['id'])) throw new Error('proposal.linked.id must be 12 lowercase hex');
      if (typeof raw['fingerprint'] !== 'string' || !SHA256_HEX.test(raw['fingerprint'])) throw new Error('proposal.linked.fingerprint must be 64 lowercase hex');
      if (typeof raw['repo'] !== 'string' || !REPO_NAME.test(raw['repo'])) throw new Error('proposal.linked.repo must be owner/repo');
      if (!isPosInt(raw['issue'])) throw new Error('proposal.linked.issue must be a positive integer');
      checkOptionalString(raw, 'url', true);
      return raw as JournalEvent;
    }
    case 'score.recorded': {
      if (!isNonEmptyString(raw['scorer'])) throw new Error('score.recorded.scorer must be non-empty');
      if (typeof raw['label'] !== 'string') throw new Error('score.recorded.label must be a string');
      if (typeof raw['score'] !== 'number' || !Number.isFinite(raw['score'])) throw new Error('score.recorded.score must be a finite number');
      if (typeof raw['passed'] !== 'boolean') throw new Error('score.recorded.passed must be boolean');
      if (typeof raw['reason'] !== 'string') throw new Error('score.recorded.reason must be a string');
      if (raw['repo'] !== null && (typeof raw['repo'] !== 'string' || !REPO_NAME.test(raw['repo']))) throw new Error('score.recorded.repo must be owner/repo or null');
      if (raw['issue'] !== null && !isPosInt(raw['issue'])) throw new Error('score.recorded.issue must be a positive integer or null');
      if (raw['pr'] !== null && !isPosInt(raw['pr'])) throw new Error('score.recorded.pr must be a positive integer or null');
      if (raw['job'] !== null && !isNonEmptyString(raw['job'])) throw new Error('score.recorded.job must be non-empty string or null');
      if (!Array.isArray(raw['sessions']) || !raw['sessions'].every((s) => typeof s === 'string')) throw new Error('score.recorded.sessions must be string[]');
      if (!isObject(raw['judge']) || !isNonEmptyString(raw['judge']['agent']) || !isNonEmptyString(raw['judge']['model'])) {
        throw new Error('score.recorded.judge must hold agent and model');
      }
      checkOptionalString(raw['judge'], 'effort', true);
      if (raw['tokens'] !== null) {
        const t = raw['tokens'];
        if (!isObject(t) || !isNonNegInt(t['input']) || !isNonNegInt(t['output']) || !isNonNegInt(t['cacheWrite'])) {
          throw new Error('score.recorded.tokens must hold non-negative integer input, output, cacheWrite or be null');
        }
      }
      return raw as JournalEvent;
    }
    case 'run.classified': {
      if (!isRisk(raw['risk'])) throw new Error(`run.classified.risk must be ${RISKS.join(', ')}`);
      return raw as JournalEvent;
    }
    case 'run.returned': {
      if (!isNonEmptyString(raw['reason'])) throw new Error('run.returned.reason must be non-empty');
      return raw as JournalEvent;
    }
    case 'run.escalated': {
      if (!isRisk(raw['fromRisk']) || !isRisk(raw['toRisk'])) throw new Error('run.escalated.fromRisk/toRisk must be valid risks');
      // The same risk escalates only to another template, whose gates the runner found tighter.
      if (rankOf(raw['toRisk'], RISKS) < rankOf(raw['fromRisk'], RISKS) || (raw['toRisk'] === raw['fromRisk'] && raw['template'] === undefined)) throw new Error('run.escalated cannot downgrade, or keep the same risk without another template');
      if (!isNonEmptyString(raw['reason'])) throw new Error('run.escalated.reason must be non-empty');
      if (raw['changedPaths'] !== undefined && (!Array.isArray(raw['changedPaths']) || !raw['changedPaths'].every((p) => typeof p === 'string'))) {
        throw new Error('run.escalated.changedPaths must be string[]');
      }
      if (raw['template'] !== undefined && !isNonEmptyString(raw['template'])) throw new Error('run.escalated.template must be non-empty');
      if (raw['planHash'] !== undefined && !isPlanHash(raw['planHash'])) throw new Error('run.escalated.planHash must be 64 lowercase hex characters');
      if (raw['template'] !== undefined && raw['planHash'] === undefined) throw new Error('run.escalated.template goes with its planHash');
      return raw as JournalEvent;
    }
    case 'pr.pushed': {
      if (!isPosInt(raw['pr'])) throw new Error('pr.pushed.pr must be a positive integer');
      if (typeof raw['headSha'] !== 'string' || !HASH_HEX.test(raw['headSha'])) throw new Error('pr.pushed.headSha must be 40 or 64 hex');
      return raw as JournalEvent;
    }
    case 'review.posted': {
      if (!isPosInt(raw['round'])) throw new Error('review.posted.round must be a positive integer');
      if (typeof raw['headSha'] !== 'string' || !HASH_HEX.test(raw['headSha'])) throw new Error('review.posted.headSha must be 40 or 64 hex');
      if (!isNonEmptyString(raw['url'])) throw new Error('review.posted.url must be non-empty');
      if (!Array.isArray(raw['threads']) || !raw['threads'].every((t) => isObject(t) && isFindingId(t['finding']) && isNonEmptyString(t['comment']))) throw new Error('review.posted.threads must list each finding with its comment');
      if (!Array.isArray(raw['withheld']) || !raw['withheld'].every(isFindingId)) throw new Error('review.posted.withheld must list finding ids');
      return raw as JournalEvent;
    }
    case 'finding.answered': {
      if (!isPosInt(raw['round'])) throw new Error('finding.answered.round must be a positive integer');
      if (!isFindingId(raw['finding'])) throw new Error('finding.answered.finding must be a finding id');
      if (!(FINDING_ANSWERS as readonly unknown[]).includes(raw['answer'])) throw new Error(`finding.answered.answer must be one of ${FINDING_ANSWERS.join(', ')}`);
      if (raw['reason'] !== undefined ? !isNonEmptyString(raw['reason']) || raw['reason'].length > MAX_ANSWER : raw['answer'] === 'rejected') throw new Error(`finding.answered.reason must hold 1 to ${MAX_ANSWER} characters, and a rejected finding needs one`);
      if (typeof raw['headSha'] !== 'string' || !HASH_HEX.test(raw['headSha'])) throw new Error('finding.answered.headSha must be 40 or 64 hex');
      return raw as JournalEvent;
    }
    case 'run.ended': {
      if (!isNonEmptyString(raw['outcome'])) throw new Error('run.ended.outcome must be non-empty');
      checkOptionalString(raw, 'reason');
      checkOptionalString(raw, 'configFingerprint');
      if (raw['taskEvent'] !== undefined) validateTaskIndexEvent(raw['taskEvent']);
      return raw as JournalEvent;
    }
    default:
      throw new Error(`unknown journal event: ${event}`);
  }
}
