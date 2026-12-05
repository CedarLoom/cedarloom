// The text kinds of text.mts: per kind its fields with their limits, and the function that fills its template.
// Order in every kind: the summary (result, decision or request) first, then what changed and why, the evidence, open points, reference detail.

export type Field = {
  about: string;
  optional?: true;
  // Most words of the value, or of each list item or item key.
  words?: number;
  // Most sentences of a text value (default 6, a paragraph).
  sentences?: number;
  // A list: the fewest and most items.
  items?: [number, number];
  // A list of objects with these keys.
  keys?: Record<string, Field>;
  oneOf?: string[];
  // Steps: sentences of at most 20 words, not 25.
  instruction?: true;
  // An identifier (a commit, a repository, a word from oneOf): no prose checks.
  plain?: true;
};

export type Values = Record<string, unknown>;
type Kind = { fields: Record<string, Field>; render: (v: Values) => string };

const text = (v: Values, name: string) => (v[name] as string | undefined) ?? '';
const list = (v: Values, name: string) => (v[name] as string[] | undefined) ?? [];
const rows = (v: Values, name: string) => (v[name] as Record<string, string>[] | undefined) ?? [];
const bullets = (items: string[]) => items.map((item) => `- ${item}`).join('\n');
const numbered = (items: string[]) => items.map((item, i) => `${i + 1}. ${item}`).join('\n');
// Joins the parts that are not empty with a blank line: an optional field left out leaves no empty heading.
const blocks = (...parts: (string | false)[]) => `${parts.filter(Boolean).join('\n\n')}\n`;
const part = (heading: string, body: string) => body !== '' && `${heading}\n\n${body}`;

const SUMMARY = (about: string): Field => ({ about, words: 70, sentences: 3 });
const OPEN: Field = { about: 'open points, risks and the defaults taken, one per item', optional: true, items: [1, 20], words: 50 };
const REF = /^[\w.-]+\/[\w.-]+(#[1-9]\d*)?$/;
// An issue or pull request number, a commit id, or a task, dispatch or message id.
const ID = /(?:[\w.-]+\/[\w.-]+)?#\d+|\b[0-9a-f]{7,40}\b|\b(?:task|ctx|msg)_[0-9a-z]+\b/;
// The line that marks a comment an agent posted under the owner's login (thread.mjs of cl-orchestration reads it).
const AGENT: Field = { about: 'yes when the comment posts under the owner\'s login: it then ends with the agent line', optional: true, oneOf: ['yes'], plain: true };
const agentLine = (v: Values) => text(v, 'agent') === 'yes' && '<!-- cedarloom: agent -->';
// A table cell: a line break would start a new row, a | would end the cell early, and a backslash before it would undo its escape.
const cell = (value: string) => value.replace(/\s*[\r\n]+\s*/g, ' ').replace(/\\/g, '\\\\').replace(/\|/g, '\\|');

const LABELS = 'abcdefgh';

export const KINDS: Record<string, Kind> = {
  goal: {
    fields: {
      summary: SUMMARY('the result wanted, in one to three sentences'),
      why: { about: 'the problem or the reason now', optional: true, words: 80 },
      done: { about: 'checks that show it is done, one per item', items: [1, 5], words: 40 },
      size: { about: 'S, M or L (L splits into several cards)', oneOf: ['S', 'M', 'L'], plain: true },
      approach: { about: 'the planned way, one step or decision per item', optional: true, items: [1, 8], words: 40 },
      outOfScope: { about: 'what this does not cover', optional: true, items: [1, 5], words: 30 },
      links: { about: 'related issues, pull requests and documents with what each is', optional: true, items: [1, 8], words: 30 },
    },
    render: (v) => blocks(
      `**Goal:** ${text(v, 'summary')}`,
      text(v, 'why') !== '' && `**Why:** ${text(v, 'why')}`,
      `**Done when:**\n${bullets(list(v, 'done'))}`,
      `**Size:** ${text(v, 'size')}`,
      part('**Approach:**', bullets(list(v, 'approach'))),
      part('**Not in scope:**', bullets(list(v, 'outOfScope'))),
      part('**Links:**', bullets(list(v, 'links'))),
    ),
  },
  bug: {
    fields: {
      summary: SUMMARY('what is wrong, in one to three sentences'),
      impact: { about: 'who or what it breaks, and how badly', words: 50 },
      steps: { about: 'how to reproduce it, one instruction per item', optional: true, items: [1, 10], words: 20, instruction: true },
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
      before: { about: 'what a user or caller saw before, one point per item', items: [1, 8], words: 40 },
      after: { about: 'what they see now, one point per item', items: [1, 20], words: 60 },
      how: { about: 'the mechanism: files, modules and how they do it', items: [1, 10], words: 40 },
      why: { about: 'why this approach', items: [1, 6], words: 50 },
      notTaken: { about: 'options not taken, each with its reason', optional: true, items: [1, 5], words: 40 },
      closes: { about: 'the issues this closes, as owner/repo#number', optional: true, items: [1, 5], plain: true },
      related: { about: 'issues it refers to without closing them, as owner/repo#number', optional: true, items: [1, 5], plain: true },
      proof: { about: 'a screenshot or preview link, or N/A with the evidence that it works', words: 50 },
      checks: { about: 'each check: the command and passed, failed or not run, with why', items: [1, 12], words: 30 },
      tests: { about: 'the tests added and that each fails without the change, or why none was added', words: 60 },
      risk: { about: 'what could break and for whom, and how to undo it', words: 100 },
      confirm: { about: 'departures and consequences the owner should confirm, one per item', optional: true, items: [1, 16], words: 50 },
      open: OPEN,
      steps: { about: 'the migration steps for existing users, in order', optional: true, items: [1, 20], words: 40, instruction: true },
    },
    render: (v) => blocks(
      part('## Summary', text(v, 'summary')),
      `## What changed\n\n**Before:**\n${bullets(list(v, 'before'))}\n\n**After:**\n${bullets(list(v, 'after'))}\n\n**How:**\n${bullets(list(v, 'how'))}`,
      part('## Why', bullets(list(v, 'why'))),
      part('**Not taken:**', bullets(list(v, 'notTaken'))),
      `## Linked issue\n\n${[...list(v, 'closes').map((ref) => `Closes ${ref}`), ...list(v, 'related').map((ref) => `Related: ${ref}`)].join('\n') || 'None'}`,
      `## Evidence\n\n**Proof:** ${text(v, 'proof')}\n\n${bullets(list(v, 'checks'))}\n\n**Tests:** ${text(v, 'tests')}`,
      part('## Risk and revert', text(v, 'risk')),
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
  approval: {
    fields: {
      gate: { about: 'the gate, one word (approvals.md of the coordinate skill)', plain: true },
      subject: { about: 'owner/repo or owner/repo#number of the issue or pull request', plain: true },
      head: { about: 'for a pull request, its 40-character head commit', optional: true, plain: true },
      issues: { about: 'the work issues this question holds back until answered, as owner/repo#number', optional: true, items: [1, 8], plain: true },
      decision: { about: 'the decision in one sentence', words: 30, sentences: 1 },
      context: { about: 'what led to the question and what is known, with links', words: 100, sentences: 5 },
      options: {
        about: 'the options, the recommended one first; a Hold row is added',
        items: [2, 4],
        keys: {
          option: { about: 'the option in a few words', words: 8 },
          impact: { about: 'what happens', words: 50 },
          tradeoff: { about: 'what it costs or rules out', words: 30 },
        },
      },
      waiting: { about: 'what keeps waiting while the owner holds', words: 20 },
      reason: { about: 'why the first option is recommended', words: 40 },
      source: { about: 'URL, or file and line', words: 40 },
      confidence: { about: 'high, medium or low, then what would raise it', words: 40 },
      whyNow: { about: 'what waits on the answer', words: 30 },
      work: { about: 'the pull requests if approved, each under 1,000 lines, in owner/repo, and their order', words: 30 },
      runsOn: { about: 'the models and efforts of the orchestrator and its subagents, from the model roles', words: 40 },
      review: { about: 'the reviewer per pull request and its level, and the security review where it applies', words: 30 },
      merges: { about: 'who merges, and the parts left for the owner', words: 30 },
      ownerSteps: { about: 'bench, deploy, login or purchase steps, or none', words: 30 },
      cost: { about: 'sessions and an estimate, marked unverified', words: 30 },
      undo: { about: 'how each part is reversed', words: 30 },
      answer: { about: 'where it lands: repository or queue', oneOf: ['repository', 'queue'], plain: true },
      folder: { about: 'for the queue, the working folder of the session that answers', optional: true, plain: true },
    },
    render: (v) => {
      const options = rows(v, 'options');
      const label = (i: number) => `(${LABELS[i]})`;
      // Every label of the table, Hold too: "a", "b" or "c".
      const choices = [...LABELS.slice(0, options.length + 1)].map((l) => `"${l}"`);
      const anyChoice = `${choices.slice(0, -1).join(', ')} or ${choices.at(-1)}`;
      const answer = text(v, 'answer') === 'queue'
        ? `in the local queue: run /cl-workflow:away off (in ${text(v, 'folder')}, from a session other than the project bot's)`
        : `in a repository: run /cl-workflow:away off in a clone of it, or comment on this issue ${anyChoice} alone, or "Owner answer (date): a." with your choice in place of "a" and your own text after it`;
      return blocks(
        `What: ${text(v, 'gate')} ${text(v, 'subject')}: ${text(v, 'decision')}`,
        text(v, 'head') !== '' && `Head: ${text(v, 'head')}`,
        list(v, 'issues').map((ref) => `Issue: ${ref}`).join('\n'),
        `Context: ${text(v, 'context')}`,
        [
          '| Option | Impact | Trade-off |',
          '|---|---|---|',
          ...options.map((o, i) => `| ${label(i)} ${cell(o['option'] ?? '')}${i === 0 ? ' (Recommended)' : ''} | ${cell(o['impact'] ?? '')} | ${cell(o['tradeoff'] ?? '')} |`),
          `| ${label(options.length)} Hold | Nothing changes | ${cell(text(v, 'waiting'))} |`,
        ].join('\n'),
        [
          `Recommended: ${label(0)} ${options[0]?.['option'] ?? ''}, because ${text(v, 'reason')}`,
          `Source: ${text(v, 'source')}`,
          `Confidence: ${text(v, 'confidence')}`,
          `Why now: ${text(v, 'whyNow')}`,
        ].join('\n'),
        [
          '| Approval | |',
          '|---|---|',
          `| Work if approved | ${cell(text(v, 'work'))} |`,
          `| Runs on | ${cell(text(v, 'runsOn'))} |`,
          `| Review | ${cell(text(v, 'review'))} |`,
          `| Merges | ${cell(text(v, 'merges'))} |`,
          `| Owner steps | ${cell(text(v, 'ownerSteps'))} |`,
          `| Cost | ${cell(text(v, 'cost'))} |`,
          `| Undo | ${cell(text(v, 'undo'))} |`,
        ].join('\n'),
        `Answer: ${answer}`,
      );
    },
  },
  question: {
    fields: {
      where: { about: 'the repository, pull request or item, named in plain words (an ID may follow its name)', words: 15 },
      decision: { about: 'the question, ending in ?; with where, at most 140 characters, and no ID', words: 25, sentences: 1 },
      header: { about: 'a chip label of at most 12 characters', plain: true },
      state: { about: 'the current state, in one or two sentences', words: 40, sentences: 2 },
      detail: { about: 'facts the answer needs beyond the state, one per item; they follow it', optional: true, items: [1, 6], words: 30 },
      options: {
        about: 'the options, the recommended one first',
        items: [2, 4],
        keys: {
          label: { about: 'the option in one to five words, no ID', words: 5 },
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

// Kind-level checks beyond the field limits.
export const KIND_CHECKS: Record<string, (v: Values) => string[]> = {
  approval: (v) => [
    ...(/^[a-z][a-z-]*$/.test(text(v, 'gate')) ? [] : ['gate: one word of lower-case letters']),
    ...(REF.test(text(v, 'subject')) ? [] : ['subject: owner/repo or owner/repo#number']),
    ...(v['head'] === undefined || /^[0-9a-f]{40}$/.test(text(v, 'head')) ? [] : ['head: a 40-character commit id']),
    ...(text(v, 'answer') === 'queue' && text(v, 'folder') === '' ? ['folder: the queue answer names the working folder'] : []),
    ...(/^(high|medium|low)\b/.test(text(v, 'confidence')) ? [] : ['confidence: starts with high, medium or low']),
    // The form approval.mjs and precheck.mjs of cl-orchestration read.
    ...list(v, 'issues').filter((ref) => !/^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9._-]+#[1-9]\d*$/.test(ref)).map((ref) => `issues: ${ref} is no owner/repo#number`),
  ],
  pr: (v) => ['closes', 'related'].flatMap((name) => list(v, name).filter((ref) => !/^[\w.-]+\/[\w.-]+#[1-9]\d*$/.test(ref)).map((ref) => `${name}: ${ref} is no owner/repo#number`)),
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
