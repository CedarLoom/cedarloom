// The text kinds of text.mts: per kind its fields with their limits, and the function that fills its template.
// Order in every kind: the summary (result, decision or request) first, then what changed and why, the evidence, open points, reference detail.
import { ID, LABEL_WORDS, OPTION_LIMITS } from '../../../core/question.mts';
import { MERGE_RISK, MERGE_RISK_FORM, mergeRisk } from '../../../watcher/grade.mts';

export type Field = {
  about: string;
  optional?: true;
  // Most words of the value, or of each list item or item key.
  words?: number;
  // A list: the fewest and most items.
  items?: [number, number];
  // A list of objects with these keys.
  keys?: Record<string, Field>;
  oneOf?: string[];
  // An identifier (a commit, a repository, a word from oneOf): no prose checks.
  plain?: true;
};

export type Values = Record<string, unknown>;
export type ClosingLine = (repo: string, n: number) => string;
// words: the most words of the filled text.
type Kind = { fields: Record<string, Field>; words?: number; render: (v: Values, closingLine: ClosingLine) => string };

const text = (v: Values, name: string) => (v[name] as string | undefined) ?? '';
const list = (v: Values, name: string) => (v[name] as string[] | undefined) ?? [];
const rows = (v: Values, name: string) => (v[name] as Record<string, string>[] | undefined) ?? [];
// A list item: its marker, then its text with every further line indented under the text, so a line break stays in the item.
const entry = (marker: string, item: string) => `${marker}${item.replace(/\n(?=.)/g, `\n${' '.repeat(marker.length)}`)}`;
const bullets = (items: string[]) => items.map((item) => entry('- ', item)).join('\n');
const numbered = (items: string[]) => items.map((item, i) => entry(`${i + 1}. `, item)).join('\n');
// Joins the parts that are not empty with a blank line: an optional field left out leaves no empty heading.
const blocks = (...parts: (string | false)[]) => `${parts.filter(Boolean).join('\n\n')}\n`;
// The Before / After table of a pull request's Summary: one row per change, a cell on one line with its pipes escaped; none: one line.
// Linear scans. A run of whitespace holding a line break becomes one space. A pipe outside a code span takes the backslashes before it doubled plus one, so the table parser removes the one and the text keeps its own; a pipe in a code span takes one backslash, as the code keeps what the table parser leaves.
const oneLine = (value: string) => {
  let out = '';
  for (let i = 0; i < value.length;) {
    if (!/\s/.test(value[i] as string)) { out += value[i++]; continue; }
    let end = i;
    while (end < value.length && /\s/.test(value[end] as string)) end++;
    const run = value.slice(i, end);
    out += run.includes('\n') ? ' ' : run;
    i = end;
  }
  return out;
};
// The end of the code span that opens with the backtick run at start, or -1 where the run never closes.
const spanEnd = (value: string, start: number, ticks: number) => {
  for (let i = start + ticks; i < value.length; i++) {
    if (value[i] !== '`') continue;
    let end = i;
    while (value[end] === '`') end++;
    if (end - i === ticks) return end;
    i = end - 1;
  }
  return -1;
};
const escapePipes = (value: string) => {
  let out = '';
  for (let i = 0; i < value.length;) {
    const char = value[i] as string;
    if (char === '`') {
      let ticks = i;
      while (value[ticks] === '`') ticks++;
      const end = spanEnd(value, i, ticks - i);
      if (end !== -1) { out += value.slice(i, end).replaceAll('|', '\\|'); i = end; continue; }
      out += value.slice(i, ticks);
      i = ticks;
    } else if (char === '\\') {
      let end = i;
      while (value[end] === '\\') end++;
      const run = value.slice(i, end);
      out += value[end] === '|' ? `${run}${run}\\|` : run;
      i = value[end] === '|' ? end + 1 : end;
    } else {
      out += char === '|' ? '\\|' : char;
      i++;
    }
  }
  return out;
};
const cell = (value: string | undefined) => escapePipes(oneLine(value ?? ''));
const beforeAfter = (changes: Record<string, string>[]) => (changes.length ? ['| Before | After |', '| --- | --- |', ...changes.map((row) => `| ${cell(row['before'])} | ${cell(row['after'])} |`)].join('\n') : 'No user-visible change');
const part = (heading: string, body: string) => body !== '' && `${heading}\n\n${body}`;

const SUMMARY = (about: string): Field => ({ about, words: 70 });
const OPEN: Field = { about: 'open points, risks and the defaults taken, one per item', optional: true, items: [1, 20], words: 50 };
// The line that marks a comment an agent posted under the owner's login (the watcher reads it).
const AGENT: Field = { about: 'yes when the comment posts under the owner\'s login and the user did not dictate it: it then ends with the agent line', optional: true, oneOf: ['yes'], plain: true };
const agentLine = (v: Values) => text(v, 'agent') === 'yes' && '<!-- cedarloom: agent -->';

// The most Done when items of a ready spec: S and M, and L.
export const MAX_DONE = 6;
export const MAX_DONE_L = 8;
export const KINDS: Record<string, Kind> = {
  goal: {
    words: 200,
    fields: {
      summary: { about: 'the result wanted, in one to three sentences', words: 40 },
      why: { about: 'the problem or the reason now', optional: true, words: 60 },
      done: { about: 'what shows it is done, one per item, each with Check: and the command that checks it in a code span', items: [1, MAX_DONE_L], words: 40 },
      size: { about: 'S, M or L (L: one coherent change that does not fit M)', oneOf: ['S', 'M', 'L'], plain: true },
      outOfScope: { about: 'what this does not cover', optional: true, items: [1, 5], words: 30 },
      links: { about: 'related issues, pull requests and documents with what each is', optional: true, items: [1, 8], words: 30 },
    },
    render: (v) => blocks(
      `**Goal:** ${text(v, 'summary')}`,
      text(v, 'why') !== '' && `**Why:** ${text(v, 'why')}`,
      `**Done when:**\n${bullets(list(v, 'done'))}`,
      `**Size:** ${text(v, 'size')}`,
      part('**Not in scope:**', bullets(list(v, 'outOfScope'))),
      part('**Links:**', bullets(list(v, 'links'))),
    ),
  },
  bug: {
    fields: {
      summary: SUMMARY('what is wrong, in one to three sentences'),
      impact: { about: 'who or what it breaks, and how badly', words: 50 },
      steps: { about: 'how to reproduce it, one instruction per item', optional: true, items: [1, 10], words: 20 },
      expected: { about: 'what should happen', words: 40 },
      actual: { about: 'what happens', words: 40 },
      evidence: { about: 'logs, links and file:line that show it', items: [1, 12], words: 50 },
      cause: { about: 'the cause, where known', optional: true, words: 80 },
      fix: { about: 'the proposed fix, one step per item', optional: true, items: [1, 10], words: 40 },
    },
    render: (v) => blocks(
      part('## Summary', text(v, 'summary')),
      part('## Impact', text(v, 'impact')),
      part('## Steps', numbered(list(v, 'steps'))),
      `## Expected and actual\n\n- **Expected:** ${text(v, 'expected')}\n- **Actual:** ${text(v, 'actual')}`,
      part('## Evidence', bullets(list(v, 'evidence'))),
      part('## Cause', text(v, 'cause')),
      part('## Fix', bullets(list(v, 'fix'))),
    ),
  },
  pr: {
    fields: {
      summary: SUMMARY('the result first, then what changed and why, for a reader new to the work'),
      changes: {
        about: 'one row per behaviour that changes, in user-visible words; left out for a refactor, CI or docs-only change, which renders as No user-visible change',
        optional: true,
        items: [1, 25],
        keys: {
          before: { about: 'what a user or caller saw or did before, or New for a new view; for a changed view its screenshot as a Markdown image, alt text "<view> before"', words: 40 },
          after: { about: 'what they see or do now; for a changed view its screenshot, alt text "<view> after"; N/A with the reason, in one row, where a screenshot is due and cannot be taken', words: 40 },
        },
      },
      how: { about: 'the mechanism: files, modules and how they do it', items: [1, 10], words: 40 },
      why: { about: 'why this approach', items: [1, 6], words: 50 },
      notTaken: { about: 'options not taken, each with its reason', optional: true, items: [1, 5], words: 40 },
      closes: { about: 'the task\'s issue and any other issue this finishes, as owner/repo#number; none when the task has no issue', items: [1, 5], plain: true },
      related: { about: 'issues it refers to without closing them, as owner/repo#number', optional: true, items: [1, 5], plain: true },
      done: {
        about: 'one row per Done when item of the task\'s issue, in its order; left out when the task has no issue',
        optional: true,
        items: [1, 12],
        keys: {
          status: { about: 'met or not met', oneOf: ['met', 'not met'], plain: true },
          item: { about: 'the done item in a few words', words: 20 },
          evidence: { about: 'the check and its result, or what is missing', words: 40 },
        },
      },
      checks: { about: 'each check: the command and passed, failed or not run, with why', items: [1, 12], words: 30 },
      tests: { about: 'the tests added and that each fails without the change, or why none was added', words: 60 },
      review: { about: 'per reviewer: each finding taken or rejected, with its one-line reason', optional: true, items: [1, 100], words: 40 },
      risk: { about: 'what could break and for whom, and how to undo it', words: 100 },
      merge: { about: `the merge risk the watcher grades the merge by, ${MERGE_RISK_FORM}`, items: [5, 5], words: 30 },
      confirm: { about: 'departures and consequences the owner should confirm, one per item', optional: true, items: [1, 16], words: 50 },
      open: OPEN,
      steps: { about: 'the migration steps for existing users, in order', optional: true, items: [1, 20], words: 40 },
    },
    render: (v, closingLine) => blocks(
      `## Summary\n\n${text(v, 'summary')}\n\n${beforeAfter(rows(v, 'changes'))}`,
      `## How\n\n${bullets(list(v, 'how'))}`,
      part('## Why', bullets(list(v, 'why'))),
      part('**Not taken:**', bullets(list(v, 'notTaken'))),
      `## Linked issue\n\n${[...list(v, 'closes').filter((ref) => ref !== 'none').map((ref) => { const [repo = '', n = ''] = ref.split('#'); return closingLine(repo, Number(n)); }), ...list(v, 'related').map((ref) => `Related: ${ref}`)].join('\n') || 'None'}`,
      part('## Done when', bullets(rows(v, 'done').map((row) => `**${row['status'] === 'met' ? 'Met' : 'Not met'}:** ${row['item']} ${row['evidence']}`))),
      `## Evidence\n\n${bullets(list(v, 'checks'))}\n\n**Tests:** ${text(v, 'tests')}`,
      part('**Review findings:**', bullets(list(v, 'review'))),
      part('## Risk and revert', text(v, 'risk')),
      part(`## ${MERGE_RISK}`, bullets(list(v, 'merge'))),
      part('## Owner to confirm', bullets(list(v, 'confirm'))),
      part('## Open points', bullets(list(v, 'open'))),
      part('## Migration', numbered(list(v, 'steps'))),
    ),
  },
  review: {
    fields: {
      summary: SUMMARY('which review, at which head (with a link), and the verdict or outcome'),
      items: {
        about: 'the findings, or the answers to them, ranked: Blocking first',
        items: [1, 20],
        keys: {
          label: { about: 'the class or the answer', oneOf: ['Blocking', 'Important', 'Minor', 'Fixed', 'Confirmed', 'Disputed', 'By design', 'Follow-up'], plain: true },
          finding: { about: 'the finding in a few words', words: 20 },
          where: { about: 'file and line, or a link', optional: true, plain: true },
          text: { about: 'the evidence, the fix or the answer, with its commit', words: 70 },
        },
      },
      open: OPEN,
      agent: AGENT,
    },
    render: (v) => blocks(
      text(v, 'summary'),
      rows(v, 'items').map((item, i) => `${i + 1}. **${item['label']}: ${item['finding']}**${item['where'] ? ` (${item['where']})` : ''} ${item['text']}`).join('\n'),
      part('**Open:**', bullets(list(v, 'open'))),
      agentLine(v),
    ),
  },
  comment: {
    fields: {
      summary: SUMMARY('the result, decision or request'),
      points: { about: 'what changed or was decided, one point per item', optional: true, items: [1, 12], words: 50 },
      evidence: { about: 'each check or source: passed, failed or not run, with links', optional: true, items: [1, 10], words: 40 },
      open: OPEN,
      next: { about: 'who acts next and on what', optional: true, words: 40 },
      agent: AGENT,
    },
    render: (v) => blocks(
      text(v, 'summary'),
      bullets(list(v, 'points')),
      part('**Evidence:**', bullets(list(v, 'evidence'))),
      part('**Open:**', bullets(list(v, 'open'))),
      text(v, 'next') !== '' && `**Next:** ${text(v, 'next')}`,
      agentLine(v),
    ),
  },
  question: {
    fields: {
      where: { about: 'the repository, pull request or item, named in plain words (an ID may follow its name)', words: 15 },
      decision: { about: 'the question, ending in ?; with where, at most 140 characters, and no ID', words: 25 },
      header: { about: 'a chip label of at most 12 characters', plain: true },
      state: { about: 'the current state, in one or two sentences', words: 40 },
      detail: { about: 'facts the answer needs beyond the state, one per item; they follow it', optional: true, items: [1, 6], words: 30 },
      options: {
        about: 'the options, the recommended one first',
        items: [...OPTION_LIMITS],
        keys: {
          label: { about: 'the option in one to five words, no ID', words: LABEL_WORDS },
          effect: { about: 'what happens', words: 25 },
          tradeoff: { about: 'what it costs or rules out', words: 20 },
        },
      },
      reason: { about: 'why the first option is recommended', words: 30 },
      confidence: { about: 'high, medium or low', oneOf: ['high', 'medium', 'low'], plain: true },
      source: { about: 'URL, or file and line', words: 25 },
      whyNow: { about: 'what waits on the answer', words: 25 },
      ifNoAnswer: { about: 'what happens if nobody answers', words: 25 },
    },
    // Both forms come from the same fields: the question tool (question, header, options) and an item ask (--comment, --ask, --option, --recommended).
    render: (v) => {
      const ask = `${text(v, 'where')}: ${text(v, 'decision')}`;
      const options = rows(v, 'options');
      const detail = (o: Record<string, string>) => `${o['effect']} Trade-off: ${o['tradeoff']}`;
      const state = [text(v, 'state'), bullets(list(v, 'detail')), `Why now: ${text(v, 'whyNow')}`].filter(Boolean).join('\n');
      const comment = `${state}\nRecommended: ${options[0]?.['label'] ?? ''}, because ${text(v, 'reason')} (confidence ${text(v, 'confidence')}; source: ${text(v, 'source')}).\nIf nobody answers: ${text(v, 'ifNoAnswer')}`;
      return `${JSON.stringify({
        tool: {
          question: `${ask}\n\n${state}\nIf nobody answers: ${text(v, 'ifNoAnswer')}`,
          header: text(v, 'header'),
          multiSelect: false,
          options: options.map((o, i) => ({
            label: i === 0 ? `${o['label']} (Recommended)` : o['label'],
            description: i === 0 ? `${detail(o)} ${text(v, 'reason')} (confidence ${text(v, 'confidence')}; source: ${text(v, 'source')})` : detail(o),
          })),
        },
        item: { comment, ask, options: options.map((o) => `${o['label']} | ${detail(o)}`), recommended: 1 },
      }, null, 2)}\n`;
    },
  },
  release: {
    fields: {
      summary: SUMMARY('what this release gives its users'),
      breaking: { about: 'each breaking change and what a user does about it', optional: true, items: [1, 10], words: 40 },
      features: { about: 'each new feature, as the user meets it', optional: true, items: [1, 15], words: 30 },
      fixes: { about: 'each fix, as the user meets it', optional: true, items: [1, 15], words: 30 },
    },
    render: (v) => blocks(
      text(v, 'summary'),
      part('## Breaking changes', bullets(list(v, 'breaking'))),
      part('## Features', bullets(list(v, 'features'))),
      part('## Fixes', bullets(list(v, 'fixes'))),
    ),
  },
};

// The sizes of a ready spec; L is one coherent change that does not fit S or M and has no independent deliverable to split off.
export const SIZES = ['S', 'M', 'L'] as const;

// A done item's check: Check: and the command in a code span, the command its first group; it never runs into a further code span.
export const CHECK = /\bCheck: `([^`\n]*[^`\s][^`\n]*)`/;

// Kind-level checks beyond the field limits.
export const KIND_CHECKS: Record<string, (v: Values) => string[]> = {
  goal: (v) => [
    ...(list(v, 'done').length > MAX_DONE && v['size'] !== 'L' ? [`done: ${list(v, 'done').length} items, not 1 to ${MAX_DONE} (size L takes up to ${MAX_DONE_L})`] : []),
    ...list(v, 'done').flatMap((item, i) => (CHECK.test(item) ? [] : [`done[${i}]: no Check: with the command in a code span`])),
  ],
  pr: (v) => {
    // closes: [none] says the task has no issue; none next to a reference is no reference.
    const closes = list(v, 'closes');
    const refs = { closes: closes.length === 1 && closes[0] === 'none' ? [] : closes, related: list(v, 'related') };
    const risk = mergeRisk(`## ${MERGE_RISK}\n\n${bullets(list(v, 'merge'))}`);
    return [...Object.entries(refs).flatMap(([name, given]) => given.filter((ref) => !/^(?!.*\.[Gg][Ii][Tt]#)[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/(?!\.\.?(?:[/#]|$))[A-Za-z0-9._-]+){1,2}#[1-9]\d*$/.test(ref)).map((ref) => `${name}: ${ref} is no owner/repo#number`)), ...('problem' in risk ? [`merge: ${risk.problem}`] : [])];
  },
  question: (v) => {
    const ask = `${text(v, 'where')}: ${text(v, 'decision')}`;
    return [
      ...(ask.length <= 140 ? [] : [`question: "${ask.slice(0, 40)}..." is ${ask.length} characters with where, over 140`]),
      ...(ask.trimEnd().endsWith('?') ? [] : ['decision: ends with ?']),
      ...(text(v, 'header').length <= 12 ? [] : ['header: at most 12 characters']),
      ...[text(v, 'decision'), ...rows(v, 'options').map((o) => o['label'] ?? '')].filter((said) => ID.test(said)).map((said) => `"${said}" holds an ID: name the thing in words, and give the ID in where or state`),
      ...(text(v, 'where').replace(new RegExp(ID.source, 'g'), ' ').split(/\s+/).filter((w) => /\p{L}{2}/u.test(w)).length >= 2 ? [] : ['where: name it in words, not by an ID alone']),
    ];
  },
  release: (v) => (['breaking', 'features', 'fixes'].some((name) => v[name] !== undefined) ? [] : ['release: at least one of breaking, features or fixes']),
};
