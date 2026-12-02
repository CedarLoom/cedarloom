// Usage: node text.mts <kind>: prints the kind's fields, each with what it holds and its limits, as JSON.
// Usage: node text.mts <kind> <fields file> <out file>: fills the kind's template from the fields (JSON), lints it and writes <out file>
// for --body-file (the question kind writes JSON with both question forms); prints the path. Exit 1 prints one line per problem and writes nothing.
// Usage: node text.mts check <file> [<template file>]: lints a text written to a project's own template, the template's own lines left out; exit 1 on a problem.
// A "warning:" line (two sentences that may say one fact twice) changes no exit code.
// Exit 2 on a usage error or a file it cannot read.
import { closeSync, constants, openSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { KIND_CHECKS, KINDS, type Field, type Values } from './text-kinds.mts';

const SENTENCE_WORDS = 25;
const INSTRUCTION_WORDS = 20;
const PARAGRAPH_SENTENCES = 6;
// Two sentences of at least this many content words that share this part of them may say the same fact.
const SAME_WORDS = 6;
const SAME_SHARE = 0.8;

// The CI's forbidden characters (.github/workflows/checks.yml): the em dash and the emoji blocks.
const EM_DASH = /\u2014/u;
const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2300}-\u{23FF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}]|\u{FE0F}/u;
const EMOTICON = /(^|\s)(?:[:;=]-?[()DPp]|<3|\^_\^)(?=\s|[.,!?]?$)/;
const ATTRIBUTION = [
  /co-authored-by:.*\b(claude|anthropic|codex|openai|chatgpt|gpt|copilot|gemini|cursor|devin)\b/i,
  /\bgenerated (with|by) \[?(claude|codex|chatgpt|copilot|gemini|ai)\b/i,
  /\b(claude\.ai\/(code|chat|share)|chatgpt\.com\/(codex|c|share))\//i,
];
// A sentence and its negation share their content words but say opposite facts.
const NEGATION = /\b(?:not|no|never|nor|none|nothing|without|cannot)\b|n't\b/i;
const STOP = new Set('a an the and or but if then than so of to in on at by for with from as is are was were be been it its this that these those not no do does did has have had will would can could may must should which who what when where how all any each one'.split(' '));

// One word for a code span or URL that keeps its letters and digits, so two lines that differ only there are not the same fact.
const token = (kind: string, value: string) => `${kind}_${value.replace(/[^\p{L}\p{N}]+/gu, '_')}`;
// Without HTML comments, also one that a removed comment leaves behind (<!-<!-- -->- x -->).
const uncommented = (value: string): string => {
  const next = value.replace(/<!--[\s\S]*?-->/g, ' ');
  return next === value ? value : uncommented(next);
};
// Prose without fenced code, HTML comments, inline code and URLs: a code span or a URL counts as one word.
const prose = (value: string) => uncommented(value)
  .replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, ' ')
  .replace(/`([^`\n]*)`/g, (_, code: string) => token('code', code))
  .replace(/https?:\/\/\S+?(?=[.,;:!?)\]]*(?:\s|$))/g, (url) => token('url', url));
const words = (value: string) => prose(value).split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word));
const sentences = (value: string) => prose(value).split(/\n+|(?<=[.!?])\s+(?=\S)/).map((s) => s.trim()).filter((s) => /[\p{L}\p{N}]/u.test(s));
const contentWords = (sentence: string) => new Set(sentence.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}_./-]*/gu)?.filter((w) => !STOP.has(w)) ?? []);
const brief = (s: string) => `"${s.split(/\s+/).slice(0, 8).join(' ')}..."`;

// A #number needs owner/repo before it: the script cannot tell which repository a bare one points to.
// Not one: an HTML entity (&#8212;) or the text of a link ([#12](url)), whose URL names the repository.
const bareNumbers = (value: string) => [...prose(value).matchAll(/([\w./-]*)(?<!&)#(\d+)\b(?!\]\()/g)]
  .filter(([, before]) => !/^[\w.-]+\/[\w.-]+$/.test(before ?? ''))
  .map(([found]) => found);

type Piece = { where: string; value: string; instruction: boolean };

// A sentence as it compares to another: case, spacing and the closing punctuation left out.
const normal = (sentence: string) => sentence.toLowerCase().replace(/\s+/g, ' ').replace(/[\s.,;:!?]+$/, '');

// The problems of a set of prose pieces (sentence length, attribution, characters, bare numbers, a sentence said twice word for word)
// and its warnings: two sentences that share most content words may say one fact twice, or two opposite facts ("grants", "denies").
function lint(pieces: Piece[]): { problems: string[]; warnings: string[] } {
  const problems: string[] = [];
  const warnings: string[] = [];
  const seen: { where: string; normal: string; content: Set<string>; negated: boolean }[] = [];
  for (const { where, value, instruction } of pieces) {
    if (ATTRIBUTION.some((pattern) => pattern.test(value))) problems.push(`${where}: AI attribution`);
    const plain = prose(value);
    if (EM_DASH.test(plain)) problems.push(`${where}: an em dash (use a comma, colon, parentheses or two sentences)`);
    if (EMOJI.test(plain) || EMOTICON.test(plain)) problems.push(`${where}: an emoji or emoticon`);
    for (const found of bareNumbers(value)) problems.push(`${where}: ${found} names no repository (write owner/repo#number or a URL)`);
    const limit = instruction ? INSTRUCTION_WORDS : SENTENCE_WORDS;
    for (const sentence of sentences(value)) {
      const count = words(sentence).length;
      if (count > limit) problems.push(`${where}: a sentence of ${count} words, over ${limit}: ${brief(sentence)}`);
      const content = contentWords(sentence);
      if (content.size < SAME_WORDS) continue;
      const same = normal(sentence);
      const negated = NEGATION.test(sentence);
      const copy = seen.find((other) => other.normal === same);
      const twin = copy ?? seen.find((other) => {
        if (other.negated !== negated) return false;
        const shared = [...content].filter((w) => other.content.has(w)).length;
        return shared / (content.size + other.content.size - shared) >= SAME_SHARE;
      });
      if (copy) problems.push(`${where}: says again what ${copy.where} says: ${brief(sentence)}`);
      else if (twin) warnings.push(`${where}: may say again what ${twin.where} says (check the two): ${brief(sentence)}`);
      seen.push({ where, normal: same, content, negated });
    }
  }
  return { problems, warnings };
}

const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';

// The problems of one value against its field, and the prose pieces it adds to the lint.
function checkValue(where: string, field: Field, value: unknown, pieces: Piece[]): string[] {
  if (field.keys) {
    const keys = field.keys;
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return [`${where}: an object with ${Object.keys(keys).join(', ')}`];
    const item = value as Values;
    return [
      ...Object.keys(item).filter((key) => !Object.hasOwn(keys, key)).map((key) => `${where}.${key}: unknown field`),
      ...Object.entries(keys).flatMap(([key, sub]) => (item[key] === undefined ? (sub.optional ? [] : [`${where}.${key}: missing`]) : checkValue(`${where}.${key}`, sub, item[key], pieces))),
    ];
  }
  if (!isText(value)) return [`${where}: a text`];
  if (field.oneOf && !field.oneOf.includes(value)) return [`${where}: one of ${field.oneOf.join(', ')}`];
  if (field.plain) return [];
  pieces.push({ where, value, instruction: field.instruction === true });
  const problems = [];
  const count = words(value).length;
  if (field.words !== undefined && count > field.words) problems.push(`${where}: ${count} words, over ${field.words}`);
  const said = sentences(value).length;
  const most = field.sentences ?? PARAGRAPH_SENTENCES;
  if (said > most) problems.push(`${where}: ${said} sentences, over ${most}`);
  return problems;
}

// The filled text of kind from values, or the problems that keep it from being written; warnings never do.
export function fill(kind: string, values: Values): { text: string; problems: []; warnings: string[] } | { text: null; problems: string[]; warnings: string[] } {
  const spec = KINDS[kind];
  if (!spec) throw new Error(`unknown kind ${kind}: ${Object.keys(KINDS).join(', ')}`);
  const pieces: Piece[] = [];
  const problems = Object.keys(values).filter((name) => !Object.hasOwn(spec.fields, name)).map((name) => `${name}: unknown field`);
  for (const [name, field] of Object.entries(spec.fields)) {
    const value = values[name];
    if (value === undefined) {
      if (!field.optional) problems.push(`${name}: missing`);
    } else if (field.items) {
      const [least, most] = field.items;
      if (!Array.isArray(value)) problems.push(`${name}: a list`);
      else {
        if (value.length < least || value.length > most) problems.push(`${name}: ${value.length} items, not ${least} to ${most}`);
        const { items: _list, ...each } = field;
        value.forEach((item, i) => problems.push(...checkValue(`${name}[${i}]`, each, item, pieces)));
      }
    } else problems.push(...checkValue(name, field, value, pieces));
  }
  // The kind's own checks read the fields' types, so they run only on fields of the right type and number.
  if (!problems.length) problems.push(...(KIND_CHECKS[kind]?.(values) ?? []));
  const { problems: found, warnings } = lint(pieces);
  problems.push(...found);
  return problems.length ? { text: null, problems, warnings } : { text: spec.render(values), problems: [], warnings };
}

// A text written without a template script: prose lines only, so tables, headings and HTML comments pass.
// Lines that the project's own template holds are its text, not the writer's: they pass too.
export const check = (text: string, template = '') => {
  const fixed = new Set(template.split('\n').map((line) => line.trim()).filter(Boolean));
  return lint(uncommented(text.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, '')).split(/\n\s*\n/)
    .map((block) => block.split('\n').filter((line) => !/^\s*(\||#{1,6}(\s|$))/.test(line) && !fixed.has(line.trim())).join('\n'))
    .map((value, i) => ({ where: `paragraph ${i + 1}`, value, instruction: false })));
};

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  const [kind, from, to, extra] = process.argv.slice(2);
  try {
    if (kind === 'check' && from !== undefined && extra === undefined) {
      const { problems, warnings } = check(readFileSync(from, 'utf8'), to === undefined ? '' : readFileSync(to, 'utf8'));
      for (const line of [...problems, ...warnings.map((w) => `warning: ${w}`)]) console.error(line);
      process.exitCode = problems.length ? 1 : 0;
    } else if (kind !== undefined && Object.hasOwn(KINDS, kind) && from === undefined) {
      console.log(JSON.stringify(KINDS[kind]?.fields, null, 2));
    } else if (kind !== undefined && Object.hasOwn(KINDS, kind) && from !== undefined && to !== undefined && extra === undefined) {
      const values: unknown = JSON.parse(readFileSync(from, 'utf8'));
      if (typeof values !== 'object' || values === null || Array.isArray(values)) throw new Error(`${from}: no JSON object`);
      const result = fill(kind, values as Values);
      for (const line of [...result.problems, ...result.warnings.map((w) => `warning: ${w}`)]) console.error(line);
      if (result.text === null) process.exitCode = 1;
      else {
        // O_NOFOLLOW: a link planted at the out path never redirects the write to another file.
        const fd = openSync(to, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW, 0o644);
        try { writeFileSync(fd, result.text); } finally { closeSync(fd); }
        console.log(to);
      }
    } else throw new Error(`usage: node text.mts <kind> [<fields file> <out file>] or check <file> [<template file>]; kinds: ${Object.keys(KINDS).join(', ')}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  }
}
