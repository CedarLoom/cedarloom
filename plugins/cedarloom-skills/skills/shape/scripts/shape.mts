// Plans and refines one or multiple goals using composable checklist templates and renders settled decisions and open
// questions in one uniform bulk text from a format template.
// Usage: node shape.mts resolve [--templates <a,b>] [--format <file>] [--json]
//        node shape.mts render <input.json> [--format <file>]
//
// Templates are shipped names or files (--templates), the format a shipped one or a file (--format); both files resolve against
// the working folder. Exit 0 on success, 1 on unexpected failure, 2 on bad input, template or format.
import { readFileSync, realpathSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { help } from '@cedarloom/shared/help';
import { isMain } from '../../../lib/main.mts';

export class BadInput extends Error {}

type Confidence = 'high' | 'medium' | 'low';
type SourceLayer = 'cli' | 'shipped';

type Decision = {
  id: string;
  topic: string;
  title: string;
  decision: string;
  reason: string;
  pros: string[];
  cons: string[];
  confidence: Confidence;
};

type QuestionOption = {
  text: string;
  pros: string[];
  cons: string[];
};

type Question = {
  topic: string;
  question: string;
  context: string;
  options?: Record<string, QuestionOption>;
  recommended: string;
  reason: string;
  confidence: Confidence;
};

type ShapeInput = {
  summary: string;
  decisions: Decision[];
  questions: Question[];
};

type ResolvedFile = {
  source: SourceLayer;
  path: string;
  content: string;
};

type ResolvedTemplate = ResolvedFile & {
  name: string;
};

type ResolvedShape = {
  format: ResolvedFile;
  templates: ResolvedTemplate[];
};

type ResolveOptions = {
  cwd?: string;
  templates?: string[];
  format?: string;
};

type Scope = { [name: string]: string | Scope[] };

const ASSETS_DIR = fileURLToPath(new URL('../assets', import.meta.url));
const DEFAULT_FORMAT_PATH = join(ASSETS_DIR, 'format.md');
const DEFAULT_TEMPLATES_DIR = join(ASSETS_DIR, 'templates');
const CONFIDENCE_LEVELS = new Set<Confidence>(['high', 'medium', 'low']);

const DEFAULT_TEMPLATES = ['general', 'architecture', 'tickets'];

const TEMPLATE_NAME = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/;
const TOP_KEYS = new Set(['summary', 'decisions', 'questions']);
const DECISION_KEYS = new Set(['id', 'topic', 'title', 'decision', 'reason', 'pros', 'cons', 'confidence']);
const QUESTION_KEYS = new Set(['topic', 'question', 'context', 'options', 'recommended', 'reason', 'confidence']);
const OPTION_KEYS = new Set(['text', 'pros', 'cons']);

// A section with its body, or a placeholder, in one pass: values substituted are never re-parsed as tags.
const TOKEN = /\{\{#([a-zA-Z]+)\}\}([\s\S]*?)\{\{\/\1\}\}|\{\{([a-zA-Z]+)\}\}/g;
const QUESTIONS_SECTION = /\{\{#questions\}\}([\s\S]*?)\{\{\/questions\}\}/;
const OPTIONS_SECTION = /\{\{#options\}\}([\s\S]*?)\{\{\/options\}\}/;
const SECTION_BLOCK = /\{\{#([a-zA-Z]+)\}\}[\s\S]*?\{\{\/\1\}\}/g;
const FULL_SECTION_OPEN = /\{\{#(?:questions|decisions)\}\}/;
const REQUIRED_QUESTION_TAGS = [
  '{{n}}',
  '{{question}}',
  '{{#options}}',
  '{{key}}',
  '{{text}}',
  '{{/options}}',
  '{{recommended}}',
  '{{confidence}}',
] as const;

const ITEM_SCHEMA: Scope = { text: '' };
const OPTION_SCHEMA: Scope = {
  key: '',
  text: '',
  pros: [ITEM_SCHEMA],
  cons: [ITEM_SCHEMA],
  hasPros: [{}],
  hasCons: [{}],
};
const DECISION_SCHEMA: Scope = {
  id: '',
  topic: '',
  hasTopic: [{}],
  title: '',
  decision: '',
  reason: '',
  confidence: '',
  pros: [ITEM_SCHEMA],
  cons: [ITEM_SCHEMA],
  hasPros: [{}],
  hasCons: [{}],
};
const QUESTION_SCHEMA: Scope = {
  n: '',
  topic: '',
  hasTopic: [{}],
  question: '',
  context: '',
  recommended: '',
  reason: '',
  confidence: '',
  options: [OPTION_SCHEMA],
  hasOptions: [{}],
};
const ROOT_SCHEMA: Scope = {
  summary: '',
  decisionCount: '',
  questionCount: '',
  answer: '',
  hasDecisions: [{}],
  hasQuestions: [{}],
  noQuestions: [{}],
  decisions: [DECISION_SCHEMA],
  questions: [QUESTION_SCHEMA],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readTextFile(file: string, label: string, optional: boolean): string | null {
  try {
    return readFileSync(file, 'utf8');
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      if (optional) return null;
      throw new BadInput(`${label} not found`);
    }
    if (code === 'EISDIR') throw new BadInput(`${label} is a directory, not a file`);
    if (code === 'ENOTDIR') throw new BadInput(`${label} path has a non-directory component`);
    if (code === 'ELOOP') throw new BadInput(`${label} has a circular symlink`);
    throw e;
  }
}

function line(value: unknown, what: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new BadInput(`${what} must be a non-empty string`);
  return value.trim().replace(/\s+/g, ' ');
}

function pathValue(value: unknown, what: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new BadInput(`${what} must be a non-empty string`);
  if (/[\r\n]/.test(value)) throw new BadInput(`${what} must not contain line breaks`);
  return value.trim();
}

function parseConfidence(value: unknown, what: string): Confidence {
  if (typeof value !== 'string' || !CONFIDENCE_LEVELS.has(value as Confidence)) {
    throw new BadInput(`${what} must be high, medium, or low`);
  }
  return value as Confidence;
}

function parseStringList(value: unknown, what: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new BadInput(`${what} must be an array of strings`);
  return value.map((item, i) => line(item, `${what}[${i}]`));
}

function parseOptionValue(value: unknown, what: string): QuestionOption {
  if (typeof value === 'string') {
    return { text: line(value, what), pros: [], cons: [] };
  }
  if (!isRecord(value)) {
    throw new BadInput(`${what} must be a string or an object with text, optional pros and cons`);
  }
  const extra = Object.keys(value).find((k) => !OPTION_KEYS.has(k));
  if (extra) throw new BadInput(`${what}.${extra} is no field; fields: ${[...OPTION_KEYS].join(', ')}`);
  return {
    text: line(value['text'], `${what}.text`),
    pros: parseStringList(value['pros'], `${what}.pros`),
    cons: parseStringList(value['cons'], `${what}.cons`),
  };
}

export function parseShapeInput(data: unknown): ShapeInput {
  if (!isRecord(data)) throw new BadInput('the input file must hold a JSON object');
  const extraTop = Object.keys(data).find((k) => !TOP_KEYS.has(k));
  if (extraTop) throw new BadInput(`top-level ${extraTop} is no field; fields: ${[...TOP_KEYS].join(', ')}`);

  const summary = line(data['summary'], 'summary');
  const rawDecisions = data['decisions'];
  const rawQuestions = data['questions'];

  if (rawDecisions !== undefined && !Array.isArray(rawDecisions)) {
    throw new BadInput('decisions must be an array');
  }
  if (rawQuestions !== undefined && !Array.isArray(rawQuestions)) {
    throw new BadInput('questions must be an array');
  }

  const seenIds = new Set<string>();
  const decisions: Decision[] = (rawDecisions ?? []).map((item: unknown, i) => {
    const at = `decisions[${i}]`;
    if (!isRecord(item)) throw new BadInput(`${at} must be an object`);
    const extra = Object.keys(item).find((k) => !DECISION_KEYS.has(k));
    if (extra) throw new BadInput(`${at}.${extra} is no field; fields: ${[...DECISION_KEYS].join(', ')}`);
    const id = item['id'] === undefined ? `D${i + 1}` : line(item['id'], `${at}.id`);
    if (!/^\S+$/.test(id)) throw new BadInput(`${at}.id "${id}" must be one word`);
    if (seenIds.has(id)) throw new BadInput(`${at}.id "${id}" duplicates an earlier decision id`);
    seenIds.add(id);
    return {
      id,
      topic: item['topic'] === undefined ? '' : line(item['topic'], `${at}.topic`),
      title: line(item['title'], `${at}.title`),
      decision: line(item['decision'], `${at}.decision`),
      reason: line(item['reason'], `${at}.reason`),
      pros: parseStringList(item['pros'], `${at}.pros`),
      cons: parseStringList(item['cons'], `${at}.cons`),
      confidence: parseConfidence(item['confidence'], `${at}.confidence`),
    };
  });

  const questions: Question[] = (rawQuestions ?? []).map((item: unknown, i) => {
    const at = `questions[${i}]`;
    if (!isRecord(item)) throw new BadInput(`${at} must be an object`);
    const extra = Object.keys(item).find((k) => !QUESTION_KEYS.has(k));
    if (extra) throw new BadInput(`${at}.${extra} is no field; fields: ${[...QUESTION_KEYS].join(', ')}`);
    const out: Question = {
      topic: item['topic'] === undefined ? '' : line(item['topic'], `${at}.topic`),
      question: line(item['question'], `${at}.question`),
      context: line(item['context'], `${at}.context`),
      recommended: line(item['recommended'], `${at}.recommended`),
      reason: line(item['reason'], `${at}.reason`),
      confidence: parseConfidence(item['confidence'], `${at}.confidence`),
    };
    if (item['options'] !== undefined) {
      const rawOptions = item['options'];
      if (!isRecord(rawOptions) || Object.keys(rawOptions).length < 2) {
        throw new BadInput(`${at}.options must map at least two keys to their text`);
      }
      // Null-prototype map keeps keys such as __proto__ as ordinary options.
      const options = Object.create(null) as Record<string, QuestionOption>;
      for (const [key, val] of Object.entries(rawOptions)) {
        if (!/^\S+$/.test(key)) throw new BadInput(`${at}.options key "${key}" must be one word`);
        options[key] = parseOptionValue(val, `${at}.options.${key}`);
      }
      if (!Object.hasOwn(options, out.recommended)) {
        throw new BadInput(`${at}.recommended must be one of its option keys: ${Object.keys(options).join(', ')}`);
      }
      out.options = options;
    }
    return out;
  });

  if (decisions.length === 0 && questions.length === 0) {
    throw new BadInput('input must contain at least one decision or question');
  }

  return { summary, decisions, questions };
}

function fill(text: string, scopes: Scope[]): string {
  const look = (name: string) => scopes.find((s) => Object.hasOwn(s, name))?.[name];
  const stray = /\{\{[^}]*\}\}/.exec(text.replace(TOKEN, ''));
  if (stray) throw new BadInput(`template: ${stray[0]} is no placeholder or closed section`);
  return text.replace(TOKEN, (_, section: string | undefined, body: string | undefined, name: string | undefined) => {
    const value = look(section ?? name ?? '');
    if (section !== undefined) {
      if (!Array.isArray(value)) throw new BadInput(`template: {{#${section}}} is no section here`);
      return value.map((item) => fill(body ?? '', [item, ...scopes])).join('');
    }
    if (typeof value !== 'string') throw new BadInput(`template: {{${name}}} is no placeholder here`);
    return value;
  });
}

function stripComments(text: string): string {
  // Repeat until fixed point: removing one comment can join parts of another (<!<!---->--).
  let out = text;
  for (let last = ''; out !== last;) {
    last = out;
    out = out
      .replace(/^[ \t]*<!--(?:(?!-->)[\s\S])*-->[ \t]*(?:\n|$)/gm, '')
      .replace(/<!--[\s\S]*?-->/g, '');
  }
  if (out.includes('<!--')) throw new BadInput('template: a <!-- comment without its -->');
  return out;
}

function cleanTemplate(text: string): string {
  return stripComments(text.replace(/\r\n?/g, '\n'))
    .replace(/^[ \t]*(\{\{[#/][a-zA-Z]+\}\})[ \t]*\n/gm, '$1')
    .replace(/^[ \t]*(\{\{[#/][a-zA-Z]+\}\})[ \t]*$/gm, '$1');
}

function stripNestedSections(body: string): string {
  let out = body;
  for (let last = ''; out !== last;) {
    last = out;
    out = out.replace(SECTION_BLOCK, '');
  }
  return out;
}

// Strips comments and standalone section-tag lines; a fragment without {{#questions}} or {{#decisions}}
// overrides only the question block inside the shipped default format template.
export function layout(template: string): string {
  const own = cleanTemplate(template);
  const block = own.trim();
  if (!block) throw new BadInput('template: empty');
  const isFull = FULL_SECTION_OPEN.test(own);
  const text = isFull
    ? own
    : cleanTemplate(readFileSync(DEFAULT_FORMAT_PATH, 'utf8')).replace(
        QUESTIONS_SECTION,
        () => `{{#questions}}${block}\n{{/questions}}`,
      );

  // Static validation catches stray tags, unclosed sections, and unknown placeholders in every branch.
  fill(text, [ROOT_SCHEMA]);

  const qMatch = QUESTIONS_SECTION.exec(text);
  const qBody = qMatch?.[1] ?? '';
  const qTopLevel = stripNestedSections(qBody);
  const qWithOptions = qBody.replace(/\{\{#hasOptions\}\}([\s\S]*?)\{\{\/hasOptions\}\}/g, '$1');
  const optMatch = OPTIONS_SECTION.exec(
    qWithOptions.replace(/\{\{#(?!options\}\})([a-zA-Z]+)\}\}[\s\S]*?\{\{\/\1\}\}/g, ''),
  );
  const optTopLevel = optMatch ? stripNestedSections(optMatch[1] ?? '') : '';

  const missing: string[] = [];
  for (const tag of ['{{n}}', '{{question}}'] as const) {
    if (!qTopLevel.includes(tag)) missing.push(tag);
  }
  if (!optMatch) {
    missing.push('{{#options}}', '{{key}}', '{{text}}', '{{/options}}');
  } else {
    for (const tag of ['{{key}}', '{{text}}'] as const) {
      if (!optTopLevel.includes(tag)) missing.push(tag);
    }
  }
  for (const tag of ['{{recommended}}', '{{confidence}}'] as const) {
    if (!qTopLevel.includes(tag)) missing.push(tag);
  }
  if (missing.length) {
    throw new BadInput(`template: each question must show ${REQUIRED_QUESTION_TAGS.join(' ')}; missing ${missing.join(' ')}`);
  }
  return text;
}

export function render(input: ShapeInput, template: string): string {
  const answer = input.questions.length
    ? input.questions.map((q, i) => `${i + 1} ${q.recommended}`).join(', ')
    : 'ok';
  const scope: Scope = {
    summary: input.summary,
    decisionCount: String(input.decisions.length),
    questionCount: String(input.questions.length),
    answer,
    hasDecisions: input.decisions.length ? [{}] : [],
    hasQuestions: input.questions.length ? [{}] : [],
    noQuestions: input.questions.length === 0 ? [{}] : [],
    decisions: input.decisions.map((d) => ({
      id: d.id,
      topic: d.topic,
      hasTopic: d.topic ? [{}] : [],
      title: d.title,
      decision: d.decision,
      reason: d.reason,
      confidence: d.confidence,
      pros: d.pros.map((text) => ({ text })),
      cons: d.cons.map((text) => ({ text })),
      hasPros: d.pros.length ? [{}] : [],
      hasCons: d.cons.length ? [{}] : [],
    })),
    questions: input.questions.map((q, i) => {
      const options = Object.entries(q.options ?? {}).map(([key, opt]) => ({
        key,
        text: opt.text,
        pros: opt.pros.map((text) => ({ text })),
        cons: opt.cons.map((text) => ({ text })),
        hasPros: opt.pros.length ? [{}] : [],
        hasCons: opt.cons.length ? [{}] : [],
      }));
      return {
        n: String(i + 1),
        topic: q.topic,
        hasTopic: q.topic ? [{}] : [],
        question: q.question,
        context: q.context,
        recommended: q.recommended,
        reason: q.reason,
        confidence: q.confidence,
        options,
        hasOptions: options.length ? [{}] : [],
      };
    }),
  };
  return `${fill(layout(template), [scope]).replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim()}\n`;
}

function canonicalTemplateName(spec: string): string {
  if (TEMPLATE_NAME.test(spec)) return spec;
  const base = basename(spec, '.md');
  return base || basename(spec);
}

function resolveOneTemplate(spec: string, cwd: string): ResolvedTemplate {
  if (TEMPLATE_NAME.test(spec)) {
    const shippedPath = join(DEFAULT_TEMPLATES_DIR, `${spec}.md`);
    const shippedText = readTextFile(shippedPath, `template ${spec}`, true);
    if (shippedText === null) throw new BadInput(`template "${spec}" not found in the shipped templates`);
    return { name: spec, source: 'shipped', path: shippedPath, content: shippedText };
  }
  const abs = resolve(cwd, spec);
  const content = readTextFile(abs, `template ${spec}`, false);
  return { name: canonicalTemplateName(spec), source: 'cli', path: abs, content: content ?? '' };
}

function resolveFormatOnly(cliFormat: string | undefined, cwd: string = process.cwd()): ResolvedFile {
  if (cliFormat !== undefined) {
    const abs = resolve(cwd, cliFormat);
    const content = readTextFile(abs, `format ${cliFormat}`, false);
    return { source: 'cli', path: abs, content: content ?? '' };
  }
  return { source: 'shipped', path: DEFAULT_FORMAT_PATH, content: readFileSync(DEFAULT_FORMAT_PATH, 'utf8') };
}

function resolveConfig(options: ResolveOptions = {}): ResolvedShape {
  const cwd = options.cwd ?? process.cwd();
  const specs = options.templates ?? DEFAULT_TEMPLATES;
  if (specs.length === 0) throw new BadInput('--templates must list at least one template');

  const templates: ResolvedTemplate[] = [];
  const seenPaths = new Set<string>();
  for (const spec of specs) {
    const item = resolveOneTemplate(pathValue(spec, '--templates entry'), cwd);
    const keyPath = realpathSync(item.path);
    if (seenPaths.has(keyPath)) continue;
    seenPaths.add(keyPath);
    templates.push(item);
  }

  const format = resolveFormatOnly(options.format, cwd);
  // Fail fast if the active format template is invalid.
  layout(format.content);
  return { format, templates };
}

function formatResolveText(resolved: ResolvedShape): string {
  const lines: string[] = [
    `Format: ${resolved.format.source} (${resolved.format.path})`,
    `Templates (${resolved.templates.length}): ${resolved.templates.map((t) => `${t.name} [${t.source}]`).join(', ')}`,
    '',
  ];
  for (const t of resolved.templates) {
    lines.push(`--- template: ${t.name} (${t.source}: ${t.path}) ---`);
    lines.push(t.content.trimEnd());
    lines.push('');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

function parseTemplateCsv(raw: string): string[] {
  const parts = raw.split(',').map((p) => p.trim());
  if (parts.length === 0 || parts.some((p) => !p)) {
    throw new BadInput('--templates must be a comma-separated list of non-empty template names or paths');
  }
  return parts;
}

function runResolve(args: string[]): void {
  const usage = 'usage: node shape.mts resolve [--templates <a,b>] [--format <file>] [--json]';
  let parsed;
  try {
    parsed = parseArgs({
      args,
      options: {
        templates: { type: 'string' },
        format: { type: 'string' },
        json: { type: 'boolean', default: false },
      },
      allowPositionals: true,
    });
  } catch (e) {
    if (String((e as NodeJS.ErrnoException).code).startsWith('ERR_PARSE_ARGS_')) {
      throw new BadInput(`${(e as Error).message}; ${usage}`);
    }
    throw e;
  }
  if (parsed.positionals.length > 0) throw new BadInput(`unexpected argument "${parsed.positionals[0]}"; ${usage}`);

  const opts: ResolveOptions = {};
  if (parsed.values.templates !== undefined) opts.templates = parseTemplateCsv(parsed.values.templates);
  if (parsed.values.format !== undefined) opts.format = parsed.values.format;

  const resolved = resolveConfig(opts);
  if (parsed.values.json) {
    process.stdout.write(`${JSON.stringify(resolved, null, 2)}\n`);
  } else {
    process.stdout.write(formatResolveText(resolved));
  }
}

function runRender(args: string[]): void {
  const usage = 'usage: node shape.mts render <input.json> [--format <file>]';
  let parsed;
  try {
    parsed = parseArgs({
      args,
      options: {
        format: { type: 'string' },
      },
      allowPositionals: true,
    });
  } catch (e) {
    if (String((e as NodeJS.ErrnoException).code).startsWith('ERR_PARSE_ARGS_')) {
      throw new BadInput(`${(e as Error).message}; ${usage}`);
    }
    throw e;
  }
  if (parsed.positionals.length !== 1) throw new BadInput(usage);
  const inputPath = parsed.positionals[0] ?? '';
  const text = readTextFile(resolve(inputPath), `input file ${inputPath}`, false);
  let data: unknown;
  try {
    data = JSON.parse(text ?? '');
  } catch (e) {
    if (e instanceof SyntaxError) throw new BadInput(`input file: ${e.message}`);
    throw e;
  }
  const input = parseShapeInput(data);
  const format = resolveFormatOnly(parsed.values.format);
  process.stdout.write(render(input, format.content));
}

function main(args: string[]): void {
  const usage = 'usage: node shape.mts <resolve|render> [options]';
  const [sub, ...rest] = args;
  if (!sub) throw new BadInput(usage);
  if (sub === 'resolve') {
    runResolve(rest);
    return;
  }
  if (sub === 'render') {
    runRender(rest);
    return;
  }
  throw new BadInput(`unknown subcommand "${sub}"; ${usage}`);
}

if (isMain(import.meta.url) && !help(import.meta.url, process.argv.slice(2))) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(`shape: ${(e as Error).message.split('\n')[0]}`);
    process.exitCode = e instanceof BadInput ? 2 : 1;
  }
}
