// The template files: reading, saving and deleting a template under its lock while its planHash is the expected one, and the instruction
// files its steps name. Each is opened without following a link, below folders only the user may write.
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readSync, realpathSync, type Stats, unlinkSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
import { withLock } from '@cedarloom/shared/lock';
import { verifyPlaceholders } from './flow-placeholders.mts';
import { type FlowChain, isChain, parseFlowTemplateStructure, validateChain, type ValidateFlowOptions, validateFlowTemplate } from './flow-schema.mts';
import { type FlowStep, type FlowTemplate, FlowValidationError } from './flow-steps.mts';
import { isObject } from '@cedarloom/shared/is-object';

export const MAX_FLOW_BYTES = 256 * 1024;
const MAX_INSTRUCTION_BYTES = 64 * 1024;
// The bytes a template's instruction files hold together, so a run's record of them (instructions.json) stays far below the artifact cap.
const MAX_INSTRUCTIONS_BYTES = 512 * 1024;
const DEFAULT_FLOW_LOCK_WAIT_MS = 5_000;

export type FlowPreview = {
  template: FlowTemplate;
  previousPlanHash: string | null;
  nextPlanHash: string;
  changed: boolean;
  stepsAdded: string[];
  stepsRemoved: string[];
  stepsChanged: string[];
};

export class FlowAccessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FlowAccessError';
  }
}

export class FlowPlanHashMismatchError extends Error {
  readonly expectedPlanHash: string | null;
  readonly actualPlanHash: string | null;

  constructor(expectedPlanHash: string | null, actualPlanHash: string | null) {
    super(`flow template planHash mismatch: expected ${expectedPlanHash ?? 'null'}, actual ${actualPlanHash ?? 'null'}`);
    this.name = 'FlowPlanHashMismatchError';
    this.expectedPlanHash = expectedPlanHash;
    this.actualPlanHash = actualPlanHash;
  }
}

const NOFOLLOW = constants.O_NOFOLLOW ?? 0;
const NONBLOCK = constants.O_NONBLOCK ?? 0;

// Recursively sorts object keys so canonical serialization and planHash are invariant to JSON key order.
function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (isObject(value)) {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(value).sort()) {
      if (value[k] !== undefined) out[k] = canonicalValue(value[k]);
    }
    return out;
  }
  return value;
}

function canonicalFlowJson(document: FlowTemplate | FlowChain): string {
  return JSON.stringify(canonicalValue(document));
}

export function planHashOf(document: FlowTemplate | FlowChain): string {
  return createHash('sha256').update(canonicalFlowJson(document)).digest('hex');
}

// The hash an open run holds its template to: planHashOf without the stages, as a changed stage name changes no run.
export function runHashOf(template: FlowTemplate): string {
  return planHashOf({ ...template, steps: template.steps.map((s) => ({ ...s, stage: undefined })) });
}

function assertDirMode(path: string, st: Stats, strictGroupWrite: boolean): void {
  if (st.isSymbolicLink() || !st.isDirectory()) throw new FlowValidationError(`${path}: not a real directory`);
  const forbidden = strictGroupWrite ? 0o022 : 0o002;
  if ((st.mode & forbidden) !== 0) {
    throw new FlowValidationError(`${path}: directory has unsafe write permissions`);
  }
  if (typeof process.getuid === 'function' && st.uid !== process.getuid()) {
    throw new FlowValidationError(`${path}: directory is not owned by the current user`);
  }
}

function rejectRawTraversal(path: string): void {
  const parts = path.split(/[\\/]/);
  if (parts.includes('..')) {
    throw new FlowValidationError(`${path}: path must not contain .. traversal segments`);
  }
}

type VerifiedFlowFile = {
  readonly file: string;
  readonly parent: string;
  readonly dev: number;
  readonly ino: number;
  readonly realRoot: string | null;
};

// Verifies parent directories and returns the canonical target path plus parent inode identity so callers can re-verify
// containment inside locks, after reads, and immediately before atomic rename (Node.js lacks openat/renameat syscalls).
function resolveVerifiedFlowFile(
  file: string,
  opts: { rootDir?: string | undefined; create: boolean; strictGroupWrite: boolean },
): VerifiedFlowFile | null {
  rejectRawTraversal(file);
  const absFile = resolve(file);
  const fileName = basename(absFile);
  if (!fileName || fileName === '.' || fileName === '..') {
    throw new FlowValidationError(`${file}: invalid flow file name`);
  }
  const parent = dirname(absFile);
  if (opts.rootDir !== undefined) {
    rejectRawTraversal(opts.rootDir);
    const absRoot = resolve(opts.rootDir);
    let rootStat: Stats;
    try {
      rootStat = lstatSync(absRoot);
    } catch (e) {
      if (!opts.create && (e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
    assertDirMode(absRoot, rootStat, opts.strictGroupWrite);
    const relFile = relative(absRoot, absFile);
    if (!relFile || relFile.startsWith('..') || isAbsolute(relFile)) {
      throw new FlowValidationError(`${file}: escapes root ${opts.rootDir}`);
    }
    const relParent = relative(absRoot, parent);
    const segments = relParent ? relParent.split(sep).filter(Boolean) : [];
    const realRoot = realpathSync(absRoot);
    let cur = absRoot;
    let parentStat: Stats = rootStat;
    for (const seg of segments) {
      if (seg === '.' || seg === '..') throw new FlowValidationError(`${file}: escapes root ${opts.rootDir}`);
      cur = join(cur, seg);
      if (opts.create) {
        try {
          mkdirSync(cur, { mode: 0o700 });
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
        }
      }
      try {
        parentStat = lstatSync(cur);
      } catch (e) {
        if (!opts.create && (e as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw e;
      }
      assertDirMode(cur, parentStat, opts.strictGroupWrite);
    }
    const realParent = realpathSync(cur);
    if (realParent !== realRoot && !realParent.startsWith(`${realRoot}${sep}`)) {
      throw new FlowValidationError(`${file}: escapes root ${opts.rootDir}`);
    }
    return { file: join(realParent, fileName), parent: realParent, dev: parentStat.dev, ino: parentStat.ino, realRoot };
  }

  // Without rootDir, create first when opts.create is true (avoiding lstat-then-mkdir race) then verify non-symlink parent.
  if (opts.create) {
    mkdirSync(parent, { recursive: true, mode: 0o700 });
  }
  let st: Stats;
  try {
    st = lstatSync(parent);
  } catch (e) {
    if (!opts.create && (e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
  assertDirMode(parent, st, opts.strictGroupWrite);
  const realParent = realpathSync(parent);
  return { file: join(realParent, fileName), parent: realParent, dev: st.dev, ino: st.ino, realRoot: null };
}

function assertVerifiedParentUnchanged(
  originalFile: string,
  expected: VerifiedFlowFile,
  opts: { rootDir?: string | undefined; strictGroupWrite: boolean },
): void {
  const rechecked = resolveVerifiedFlowFile(originalFile, {
    rootDir: opts.rootDir,
    create: false,
    strictGroupWrite: opts.strictGroupWrite,
  });
  if (
    rechecked === null ||
    rechecked.file !== expected.file ||
    rechecked.parent !== expected.parent ||
    rechecked.dev !== expected.dev ||
    rechecked.ino !== expected.ino ||
    rechecked.realRoot !== expected.realRoot
  ) {
    throw new FlowValidationError(`${originalFile}: parent directory changed during flow operation`);
  }
}

const UTF8_DECODER = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function readBoundedFlowBytes(file: string, limit = MAX_FLOW_BYTES): Buffer | null {
  let fd: number;
  try {
    fd = openSync(file, constants.O_RDONLY | NOFOLLOW | NONBLOCK);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) throw new FlowValidationError(`${file}: not a regular file`);
    if (st.size > limit) throw new FlowValidationError(`${file}: exceeds ${limit} byte limit`);
    const chunks: Buffer[] = [];
    let total = 0;
    const chunkSize = 65_536;
    const scratch = Buffer.allocUnsafe(chunkSize);
    for (;;) {
      const remaining = limit + 1 - total;
      const n = readSync(fd, scratch, 0, Math.min(chunkSize, remaining), null);
      if (n === 0) break;
      total += n;
      if (total > limit) throw new FlowValidationError(`${file}: exceeds ${limit} byte limit`);
      chunks.push(Buffer.from(scratch.subarray(0, n)));
    }
    return Buffer.concat(chunks, total);
  } finally {
    closeSync(fd);
  }
}

// Computes the compare-and-write hash of an existing flow file without requiring it to still validate.
// A chain is its hash alone. Structurally valid templates and chains use their canonical planHash (matching load/save/validate); corrupt or invalid files
// fall back to SHA-256 of their raw bytes so preview and save --expect can still replace them safely under CAS.
function inspectExistingFlow(existingBytes: Buffer): { template: FlowTemplate | null; planHash: string } {
  try {
    const parsed: unknown = JSON.parse(UTF8_DECODER.decode(existingBytes));
    if (isChain(parsed)) return { template: null, planHash: planHashOf(validateChain(parsed, 'user')) };
    const template = parseFlowTemplateStructure(parsed);
    return { template, planHash: planHashOf(template) };
  } catch (e) {
    if (e instanceof TypeError || e instanceof SyntaxError || e instanceof FlowValidationError) {
      return {
        template: null,
        planHash: createHash('sha256').update(existingBytes).digest('hex'),
      };
    }
    throw e;
  }
}

function formatFlowForDisk(document: FlowTemplate | FlowChain): string {
  const formatted = `${JSON.stringify(canonicalValue(document), null, 2)}\n`;
  if (Buffer.byteLength(formatted, 'utf8') > MAX_FLOW_BYTES) {
    throw new FlowValidationError(`flow template serialized size exceeds ${MAX_FLOW_BYTES} byte limit`);
  }
  return formatted;
}

// An instruction file a template's step names, as read: its text and the sha256 of its bytes.
export type InstructionFile = { step: string; file: string; path: string; text: string; sha256: string };

// The instruction files a template's steps name, the steps of its parallel branches too, each step by its place: its id, under a
// parallel step <parallel>/<branch>/<id>, as a step id is unique within its own branch alone.
export function instructionFilesOf(steps: readonly FlowStep[], prefix = ''): { step: string; file: string }[] {
  return steps.flatMap((s) => (s.kind === 'parallel' ? s.branches.flatMap((b) => instructionFilesOf(b.steps, `${prefix}${s.id}/${b.id}/`)) : s.kind === 'instruction' && s.file !== undefined ? [{ step: `${prefix}${s.id}`, file: s.file }] : []));
}

/** The skills steps name, those of parallel branches too. */
export const stepSkillsOf = (steps: readonly FlowStep[]): string[] =>
  steps.flatMap((s) => (s.kind === 'parallel' ? s.branches.flatMap((b) => stepSkillsOf(b.steps)) : 'skill' in s && s.skill !== undefined ? [s.skill] : []));

// Reads the instruction files template names from folder's instructions folder: each folder below rootDir a real folder of the user's,
// the file a regular file of at most MAX_INSTRUCTION_BYTES of UTF-8, opened without following a link, so a template reads no file of
// another layer. trusted: a builtin template's folder, the plugin's install, which another account may own (a system-wide install); its
// file is still opened without following a link.
export type InstructionFolder = { folder: string; rootDir: string; strictGroupWrite: boolean; trusted?: boolean };
export function readInstructionFiles(template: FlowTemplate, opts: InstructionFolder): InstructionFile[] {
  // A branch step's error names its place as the template's other errors do: <parallel>/<branch>: step <id>.
  const label = (step: string) => (step.includes('/') ? `${step.slice(0, step.lastIndexOf('/'))}: step ${step.slice(step.lastIndexOf('/') + 1)}: ` : `step ${step}: `);
  const read = instructionFilesOf(template.steps).map(({ step, file }) => ({ step, ...readInstructionFile(file, opts, label(step)) }));
  const bytes = [...new Map(read.map((r) => [r.file, Buffer.byteLength(r.text)])).values()].reduce((a, b) => a + b, 0);
  if (bytes > MAX_INSTRUCTIONS_BYTES) throw new FlowValidationError(`the instruction files of template ${template.id} hold ${bytes} bytes together, more than ${MAX_INSTRUCTIONS_BYTES}`);
  // A file's placeholders are its step's text's.
  verifyPlaceholders(template.steps, template.entry, '', new Map(), new Map(read.map((r) => [r.step, r.text])));
  return read;
}

// The file-system errors that mean an instruction file cannot be used, as no retry changes them.
const UNUSABLE_FILE = new Set(['EACCES', 'EPERM', 'ELOOP', 'ENOTDIR', 'EISDIR', 'ENXIO']);

// One instruction file below opts.folder's instructions folder, read as readInstructionFiles reads it; an error names it after label.
export function readInstructionFile(file: string, opts: InstructionFolder, label = ''): { file: string; path: string; text: string; sha256: string } {
  const path = join(opts.folder, 'instructions', ...file.split('/'));
  try {
    const verified = opts.trusted ? null : resolveVerifiedFlowFile(path, { rootDir: opts.rootDir, create: false, strictGroupWrite: opts.strictGroupWrite });
    if (!opts.trusted && verified === null) throw new FlowValidationError('does not exist');
    const bytes = readBoundedFlowBytes(verified?.file ?? path, MAX_INSTRUCTION_BYTES);
    if (verified !== null) assertVerifiedParentUnchanged(path, verified, { rootDir: opts.rootDir, strictGroupWrite: opts.strictGroupWrite });
    if (bytes === null) throw new FlowValidationError('does not exist');
    const text = UTF8_DECODER.decode(bytes);
    if (!/\S/.test(text)) throw new FlowValidationError('holds no text');
    return { file, path, text, sha256: createHash('sha256').update(bytes).digest('hex') };
  } catch (e) {
    // A file this user may not open, a link, or no file names the step and the file; an error that may clear up (EMFILE, EIO) is thrown
    // as it is, so the run's start is tried again.
    if (e instanceof FlowValidationError || e instanceof TypeError || UNUSABLE_FILE.has(String((e as NodeJS.ErrnoException).code))) {
      throw new FlowValidationError(`${label}instruction file ${file}: ${(e as Error).message}`);
    }
    throw e;
  }
}

export function loadFlowTemplate(
  file: string,
  opts: ValidateFlowOptions & { rootDir?: string | undefined } = {},
): { template: FlowTemplate; planHash: string; canonicalJson: string } {
  const strictGroupWrite = opts.layer === 'user';
  const verified = resolveVerifiedFlowFile(file, { rootDir: opts.rootDir, create: false, strictGroupWrite });
  if (verified === null) throw new FlowValidationError(`${file}: does not exist`);
  const rawBytes = readBoundedFlowBytes(verified.file);
  assertVerifiedParentUnchanged(file, verified, { rootDir: opts.rootDir, strictGroupWrite });
  if (rawBytes === null) throw new FlowValidationError(`${file}: does not exist`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(UTF8_DECODER.decode(rawBytes));
  } catch (e) {
    throw new FlowValidationError(`${file}: invalid JSON (${(e as Error).message})`);
  }
  const template = validateFlowTemplate(parsed, opts);
  const canonicalJson = canonicalFlowJson(template);
  return { template, planHash: planHashOf(template), canonicalJson };
}

// The saved template or chain in file as inspectExistingFlow gives it; null where there is none.
function readExistingFlow(file: string, opts: { rootDir?: string | undefined; layer?: ValidateFlowOptions['layer'] }): ReturnType<typeof inspectExistingFlow> | null {
  const strictGroupWrite = opts.layer === 'user';
  const verified = resolveVerifiedFlowFile(file, { rootDir: opts.rootDir, create: false, strictGroupWrite });
  if (verified === null) return null;
  const bytes = readBoundedFlowBytes(verified.file);
  assertVerifiedParentUnchanged(file, verified, { rootDir: opts.rootDir, strictGroupWrite });
  return bytes === null ? null : inspectExistingFlow(bytes);
}

// The planHash a save or delete of the user's file must expect; null where there is no file.
export const savedPlanHash = (file: string, rootDir: string): string | null => readExistingFlow(file, { rootDir, layer: 'user' })?.planHash ?? null;

export function previewFlowTemplate(
  raw: unknown,
  opts: ValidateFlowOptions & { file?: string | undefined; rootDir?: string | undefined } = {},
): FlowPreview {
  const template = validateFlowTemplate(raw, opts);
  formatFlowForDisk(template);
  const nextPlanHash = planHashOf(template);

  const existing = opts.file === undefined ? null : readExistingFlow(opts.file, opts);
  const previous = existing?.template ?? null;
  const previousPlanHash = existing?.planHash ?? null;

  const prevMap = new Map((previous?.steps ?? []).map((s) => [s.id, JSON.stringify(canonicalValue(s))]));
  const nextMap = new Map(template.steps.map((s) => [s.id, JSON.stringify(canonicalValue(s))]));
  const stepsAdded = [...nextMap.keys()].filter((id) => !prevMap.has(id));
  const stepsRemoved = [...prevMap.keys()].filter((id) => !nextMap.has(id));
  const stepsChanged = [...nextMap.entries()].filter(([id, val]) => prevMap.has(id) && prevMap.get(id) !== val).map(([id]) => id);

  return {
    template,
    previousPlanHash,
    nextPlanHash,
    changed: previous === null || previousPlanHash !== nextPlanHash,
    stepsAdded,
    stepsRemoved,
    stepsChanged,
  };
}

export function saveFlowTemplate(
  file: string,
  raw: unknown,
  opts: ValidateFlowOptions & {
    expectedPlanHash: string | null;
    rootDir?: string | undefined;
    lockWaitMs?: number | undefined;
  },
): { file: string; template: FlowTemplate; previousPlanHash: string | null; planHash: string } {
  if (opts.layer === 'builtin') {
    throw new FlowValidationError('builtin flow templates are read-only and cannot be saved');
  }
  // Preserve opts.layer verbatim so omitted layer + baseFloor enforces project tightening consistently with validate/preview/load.
  const template = validateFlowTemplate(raw, opts);
  if (template.id.includes('/')) {
    throw new FlowValidationError('the flow templates CedarLoom and extensions ship are read-only and cannot be saved');
  }
  return { ...writeFlowFile(file, template, opts), template };
}

// Saves a chain, checked by the caller, to the user's file as saveFlowTemplate saves a template.
export const saveFlowChain = (file: string, chain: FlowChain, opts: { expectedPlanHash: string | null; rootDir: string }) => writeFlowFile(file, chain, { ...opts, layer: 'user' });

// Writes a checked document to file under its lock, only while the saved one has the expected planHash.
function writeFlowFile(
  file: string,
  document: FlowTemplate | FlowChain,
  opts: { layer?: ValidateFlowOptions['layer']; expectedPlanHash: string | null; rootDir?: string | undefined; lockWaitMs?: number | undefined },
): { file: string; previousPlanHash: string | null; planHash: string } {
  const formatted = formatFlowForDisk(document);
  const nextPlanHash = planHashOf(document);
  const strictGroupWrite = opts.layer === 'user';

  const verified = resolveVerifiedFlowFile(file, { rootDir: opts.rootDir, create: true, strictGroupWrite })!;

  return withLock(`${verified.file}.lock`, () => {
    assertVerifiedParentUnchanged(file, verified, { rootDir: opts.rootDir, strictGroupWrite });
    const existingBytes = readBoundedFlowBytes(verified.file);
    const currentPlanHash = existingBytes === null ? null : inspectExistingFlow(existingBytes).planHash;

    if (opts.expectedPlanHash !== currentPlanHash) {
      throw new FlowPlanHashMismatchError(opts.expectedPlanHash, currentPlanHash);
    }

    writeFileAtomic(verified.file, formatted, {
      beforeRename: (stat) => {
        if (stat.dev !== verified.dev) throw new FlowValidationError(`${verified.file}: unexpected temporary file target`);
        assertVerifiedParentUnchanged(file, verified, { rootDir: opts.rootDir, strictGroupWrite });
      },
    });

    return { file: verified.file, previousPlanHash: currentPlanHash, planHash: nextPlanHash };
  }, opts.lockWaitMs ?? DEFAULT_FLOW_LOCK_WAIT_MS);
}

// Deletes a user or project template file, or a user's chain file, while its planHash is expectedPlanHash, under the lock save takes. A missing file is a
// mismatch against null; a link, a builtin template or a parent that changed meanwhile is refused.
export function deleteFlowTemplate(
  file: string,
  opts: { layer: 'user' | 'project'; expectedPlanHash: string; rootDir?: string | undefined; lockWaitMs?: number | undefined },
): { file: string; deletedPlanHash: string } {
  const strictGroupWrite = opts.layer === 'user';
  const verified = resolveVerifiedFlowFile(file, { rootDir: opts.rootDir, create: false, strictGroupWrite });
  if (verified === null) throw new FlowPlanHashMismatchError(opts.expectedPlanHash, null);
  return withLock(`${verified.file}.lock`, () => {
    assertVerifiedParentUnchanged(file, verified, { rootDir: opts.rootDir, strictGroupWrite });
    const existingBytes = readBoundedFlowBytes(verified.file);
    if (existingBytes === null) throw new FlowPlanHashMismatchError(opts.expectedPlanHash, null);
    const existing = inspectExistingFlow(existingBytes);
    if (existing.template?.id.includes('/')) {
      throw new FlowValidationError('the flow templates CedarLoom and extensions ship are read-only and cannot be deleted');
    }
    if (existing.planHash !== opts.expectedPlanHash) throw new FlowPlanHashMismatchError(opts.expectedPlanHash, existing.planHash);
    assertVerifiedParentUnchanged(file, verified, { rootDir: opts.rootDir, strictGroupWrite });
    // unlink removes the entry itself: a link put there since the read goes, never its target.
    unlinkSync(verified.file);
    return { file: verified.file, deletedPlanHash: existing.planHash };
  }, opts.lockWaitMs ?? DEFAULT_FLOW_LOCK_WAIT_MS);
}
