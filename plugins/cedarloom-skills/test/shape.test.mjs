import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gitEnv } from '../lib/git.mts';
import {
  BadInput,
  layout,
  parseShapeInput,
  render,
} from '../skills/shape/scripts/shape.mts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SKILL_DIR = join(ROOT, 'skills/shape');
const SCRIPT = join(SKILL_DIR, 'scripts/shape.mts');
const DEFAULT_FORMAT = readFileSync(join(SKILL_DIR, 'assets/format.md'), 'utf8');

const FULL_INPUT = {
  summary: 'Two goals shaped for the export command; one decision settled by repo rules and two need your call.',
  decisions: [
    {
      topic: 'architecture',
      title: 'Zero runtime dependencies',
      decision: 'Use Node.js built-ins only for template rendering.',
      reason: 'Repository rules forbid external runtime dependencies in skill scripts.',
      pros: ['Runs standalone with Node.js', 'No supply chain risk'],
      cons: ['Template parser is maintained locally'],
      confidence: 'high',
    },
  ],
  questions: [
    {
      topic: 'tickets',
      question: 'Split the ticket?',
      context: 'It needs five Done when items, one over the size M limit.',
      options: {
        yes: {
          text: 'Two tickets, parser first',
          pros: ['Each part ships and reverts alone'],
          cons: ['Two review cycles'],
        },
        no: {
          text: 'One ticket, drop docs item',
          pros: ['Single PR'],
          cons: ['Docs follow up needed'],
        },
      },
      recommended: 'yes',
      reason: 'Each part ships and reverts alone.',
      confidence: 'high',
    },
    {
      topic: 'general',
      question: 'Which output format comes first?',
      context: 'Users asked for both; the importer reads only JSON today.',
      options: { A: 'JSON', B: 'CSV' },
      recommended: 'A',
      reason: 'The importer reads JSON so a round trip test covers it.',
      confidence: 'medium',
    },
  ],
};

const FULL_OUTPUT = `Two goals shaped for the export command; one decision settled by repo rules and two need your call.

## Decisions made (1)

- **D1 [architecture] Zero runtime dependencies:** Use Node.js built-ins only for template rendering. (confidence: high)
  - Why: Repository rules forbid external runtime dependencies in skill scripts.
  - Pros:
    - Runs standalone with Node.js
    - No supply chain risk
  - Cons:
    - Template parser is maintained locally

## Needs your decision (2)

1. [tickets] **Split the ticket?** It needs five Done when items, one over the size M limit.
   - yes: Two tickets, parser first
     - Pros:
       - Each part ships and reverts alone
     - Cons:
       - Two review cycles
   - no: One ticket, drop docs item
     - Pros:
       - Single PR
     - Cons:
       - Docs follow up needed
   - Recommended: yes (confidence: high). Each part ships and reverts alone.

2. [general] **Which output format comes first?** Users asked for both; the importer reads only JSON today.
   - A: JSON
   - B: CSV
   - Recommended: A (confidence: medium). The importer reads JSON so a round trip test covers it.

Answer in one reply, for example \`1 yes, 2 A\` or \`override D1: ...\`, or \`ok\` to accept all decisions and recommendations.
`;

const RENDER_ONLY_INPUT = {
  summary: 'Spec drafted; two questions remain.',
  decisions: [],
  questions: [
    {
      question: 'Keep --out flag name?',
      context: 'Other commands use --out for output files.',
      options: { yes: 'Keep --out', no: 'Rename to --output' },
      recommended: 'yes',
      reason: 'Matches existing CLI conventions.',
      confidence: 'high',
    },
    {
      question: 'Default timeout seconds?',
      context: 'Network calls have no default timeout today.',
      recommended: '30',
      reason: 'Fast enough to catch hangs without false positives.',
      confidence: 'low',
    },
  ],
};

const RENDER_ONLY_OUTPUT = `Spec drafted; two questions remain.

## Needs your decision (2)

1. **Keep --out flag name?** Other commands use --out for output files.
   - yes: Keep --out
   - no: Rename to --output
   - Recommended: yes (confidence: high). Matches existing CLI conventions.

2. **Default timeout seconds?** Network calls have no default timeout today.
   - Recommended: 30 (confidence: low). Fast enough to catch hangs without false positives.

Answer in one reply, for example \`1 yes, 2 30\`, or \`ok\` to accept all recommendations.
`;

const DECISIONS_ONLY_INPUT = {
  summary: 'All points are settled by existing code; review before starting.',
  decisions: [
    {
      id: 'D1',
      topic: 'general',
      title: 'Reuse existing parser',
      decision: 'Extend parseArgs helper instead of adding a new module.',
      reason: 'Keeps one source of truth.',
      confidence: 'high',
    },
  ],
  questions: [],
};

const DECISIONS_ONLY_OUTPUT = `All points are settled by existing code; review before starting.

## Decisions made (1)

- **D1 [general] Reuse existing parser:** Extend parseArgs helper instead of adding a new module. (confidence: high)
  - Why: Keeps one source of truth.

Reply \`ok\` to accept all decisions, or \`override D1: ...\` to change any decision.
`;

const SHORT_Q = '{{n}} {{question}}{{#options}} {{key}}={{text}}{{/options}} -> {{recommended}} ({{confidence}})';

function withTemp(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'shape-'));
  try {
    const home = join(dir, 'home');
    const config = join(dir, 'config');
    const work = join(dir, 'work');
    for (const d of [home, config, work]) mkdirSync(d);
    writeFileSync(join(dir, 'full.json'), JSON.stringify(FULL_INPUT));
    writeFileSync(join(dir, 'only-q.json'), JSON.stringify(RENDER_ONLY_INPUT));
    return fn({
      dir,
      home,
      config,
      work,
      fullInput: join(dir, 'full.json'),
      onlyQInput: join(dir, 'only-q.json'),
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writeAt(file, text) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

function runShape(args, { cwd, home, config, script = SCRIPT }) {
  // Empty PATH: no cedarloom.
  const env = { ...gitEnv(process.env), PATH: '', HOME: home, XDG_CONFIG_HOME: config };
  return spawnSync(process.execPath, [script, ...args], {
    cwd,
    env,
    encoding: 'utf8',
    timeout: 30_000,
    killSignal: 'SIGKILL',
    windowsHide: true,
  });
}

test('shape.mts --help prints usage and exits 0 without cedarloom on PATH', () => {
  withTemp(({ home, config, work }) => {
    const r = runShape(['--help'], { cwd: work, home, config });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Usage: node shape\.mts resolve/);
    assert.match(r.stdout, /node shape\.mts render/);
  });
});

test('render produces exact bulk output for decisions + questions, render-only, and decisions-only', () => {
  assert.equal(render(parseShapeInput(FULL_INPUT), DEFAULT_FORMAT), FULL_OUTPUT);
  assert.equal(render(parseShapeInput(RENDER_ONLY_INPUT), DEFAULT_FORMAT), RENDER_ONLY_OUTPUT);
  // Omitting `decisions` behaves identically to `decisions: []`.
  const { decisions: _omitted, ...noDecisionsKey } = RENDER_ONLY_INPUT;
  assert.equal(render(parseShapeInput(noDecisionsKey), DEFAULT_FORMAT), RENDER_ONLY_OUTPUT);
  assert.equal(render(parseShapeInput(DECISIONS_ONLY_INPUT), DEFAULT_FORMAT), DECISIONS_ONLY_OUTPUT);

  withTemp(({ home, config, work, fullInput, onlyQInput }) => {
    const rFull = runShape(['render', fullInput], { cwd: work, home, config });
    assert.equal(rFull.status, 0, rFull.stderr);
    assert.equal(rFull.stdout, FULL_OUTPUT);

    const rOnly = runShape(['render', onlyQInput], { cwd: work, home, config });
    assert.equal(rOnly.status, 0, rOnly.stderr);
    assert.equal(rOnly.stdout, RENDER_ONLY_OUTPUT);
  });
});

test('resolve defaults to shipped templates and format', () => {
  withTemp(({ home, config, work }) => {
    const r = runShape(['resolve', '--json'], { cwd: work, home, config });
    assert.equal(r.status, 0, r.stderr);
    const data = JSON.parse(r.stdout);
    assert.equal(data.format.source, 'shipped');
    assert.deepEqual(
      data.templates.map((t) => [t.name, t.source]),
      [['general', 'shipped'], ['architecture', 'shipped'], ['tickets', 'shipped']],
    );

    const textRes = runShape(['resolve'], { cwd: work, home, config });
    assert.equal(textRes.status, 0, textRes.stderr);
    assert.match(textRes.stdout, /Templates \(3\): general \[shipped\], architecture \[shipped\], tickets \[shipped\]/);
    assert.match(textRes.stdout, /# General checklist/);
    assert.match(textRes.stdout, /# Architecture checklist/);
    assert.match(textRes.stdout, /# Tickets checklist/);
  });
});

test('--format takes a custom format file for resolve and render', () => {
  withTemp(({ dir, home, config, work, fullInput }) => {
    const formatPath = join(dir, 'custom-format.md');
    writeAt(formatPath, `<!-- Team layout. -->\nCUSTOM-MARKER {{summary}}\n{{#questions}}\n${SHORT_Q}\n{{/questions}}\n`);

    const res = runShape(['resolve', '--format', formatPath, '--json'], { cwd: work, home, config });
    assert.equal(res.status, 0, res.stderr);
    const { format } = JSON.parse(res.stdout);
    assert.equal(format.source, 'cli');
    assert.equal(format.path, formatPath);

    const rendered = runShape(['render', '--format', formatPath, fullInput], { cwd: work, home, config });
    assert.equal(rendered.status, 0, rendered.stderr);
    assert.match(rendered.stdout, /CUSTOM-MARKER /);
    assert.notEqual(rendered.stdout, FULL_OUTPUT);
  });
});

test('--templates takes shipped names and files, keeps distinct files of one name, and refuses a missing or empty entry', () => {
  withTemp(({ dir, home, config, work }) => {
    const extraPath = join(dir, 'custom-extra.md');
    writeAt(extraPath, '# Custom Extra\n');

    const rExplicit = runShape(['resolve', '--templates', `tickets,${extraPath}`, '--json'], { cwd: work, home, config });
    assert.equal(rExplicit.status, 0, rExplicit.stderr);
    assert.deepEqual(
      JSON.parse(rExplicit.stdout).templates.map((t) => [t.name, t.source]),
      [['tickets', 'shipped'], ['custom-extra', 'cli']],
    );

    // Distinct files sharing basename `general` both stay active; consecutive spaces in paths are preserved.
    const spacedPath = join(dir, 'my  docs/general.md');
    writeAt(spacedPath, '# Custom General\n');
    const rSameBase = runShape(['resolve', '--templates', `${spacedPath},general,general`, '--json'], { cwd: work, home, config });
    assert.equal(rSameBase.status, 0, rSameBase.stderr);
    assert.deepEqual(
      JSON.parse(rSameBase.stdout).templates.map((t) => [t.name, t.source]),
      [['general', 'cli'], ['general', 'shipped']],
    );

    for (const [args, pattern] of [
      [['resolve', '--templates', 'missing-name'], /template "missing-name" not found/],
      [['resolve', '--templates', 'general,,tickets'], /comma-separated list of non-empty/],
    ]) {
      const bad = runShape(args, { cwd: work, home, config });
      assert.equal(bad.status, 2, `expected exit 2 for ${args.join(' ')}, got ${bad.status}: ${bad.stderr}`);
      assert.match(bad.stderr, pattern);
    }
  });
});

test('bad inputs, invalid confidence, and broken format templates fail deterministically with exit 2', () => {
  const badInputs = [
    [{ summary: 'S', decisions: [], questions: [] }, /at least one decision or question/],
    [{ ...FULL_INPUT, extra: 1 }, /top-level extra is no field/],
    [{ ...FULL_INPUT, decisions: [{ ...FULL_INPUT.decisions[0], confidence: 'sure' }] }, /decisions\[0\]\.confidence must be high, medium, or low/],
    [{ ...FULL_INPUT, questions: [{ ...FULL_INPUT.questions[0], confidence: 'certain' }] }, /questions\[0\]\.confidence must be high, medium, or low/],
    [{ ...FULL_INPUT, questions: [{ ...FULL_INPUT.questions[0], recommended: 'maybe' }] }, /recommended must be one of its option keys: yes, no/],
    [{ ...FULL_INPUT, questions: [{ ...FULL_INPUT.questions[0], options: { yes: 'only one' } }] }, /at least two keys/],
    [{ ...FULL_INPUT, questions: [{ ...FULL_INPUT.questions[0], answer: 'x' }] }, /questions\[0\]\.answer is no field/],
    [
      {
        ...FULL_INPUT,
        decisions: [
          { ...FULL_INPUT.decisions[0], id: 'D1' },
          { ...FULL_INPUT.decisions[0], id: 'D1' },
        ],
      },
      /duplicates an earlier decision id/,
    ],
  ];
  for (const [data, pattern] of badInputs) {
    assert.throws(
      () => parseShapeInput(data),
      (e) => e instanceof BadInput && pattern.test(e.message),
      String(pattern),
    );
  }

  const badTemplates = [
    [`{{summary}}\n{{#questions}}${SHORT_Q} {{titel}}{{/questions}}`, /\{\{titel\}\} is no placeholder here/],
    // Unknown placeholder inside {{#decisions}} is caught even when decisions is empty!
    [`{{summary}}\n{{#decisions}}{{titel}}{{/decisions}}\n{{#questions}}${SHORT_Q}{{/questions}}`, /\{\{titel\}\} is no placeholder here/],
    [`{{summary}}\n{{#questions}}${SHORT_Q}`, /\{\{#questions\}\} is no placeholder or closed section/],
    [`{{#options}}{{key}}{{/options}}{{#questions}}${SHORT_Q}{{/questions}}`, /\{\{#options\}\} is no section here/],
    [`{{summary}} <!<!---->-- {{#questions}}${SHORT_Q}{{/questions}}`, /a <!-- comment without its -->/],
    ['{{summary}}\n{{#questions}}{{n}}. {{question}} {{#options}}{{key}}={{text}}{{/options}} -> {{recommended}}\n{{/questions}}', /missing \{\{confidence\}\}/],
    ['{{n}}. {{question}} -> {{recommended}} ({{confidence}})', /missing \{\{#options\}\} \{\{key\}\} \{\{text\}\} \{\{\/options\}\}/],
    ['{{summary}}\n{{#questions}}{{n}} {{question}} {{key}} {{text}} {{#options}}x{{/options}} {{recommended}} {{confidence}}{{/questions}}', /\{\{key\}\} is no placeholder here/],
    // Nesting bypasses rejected: option {{text}} hidden inside {{#pros}}, or {{recommended}}/{{confidence}} hidden inside {{#options}}.
    ['{{summary}}\n{{#questions}}{{n}}. {{question}} {{#options}}- {{key}}{{#pros}} {{text}}{{/pros}}{{/options}} -> {{recommended}} ({{confidence}}){{/questions}}', /missing \{\{text\}\}/],
    ['{{summary}}\n{{#questions}}{{n}}. {{question}} {{#options}}- {{key}}: {{text}} -> {{recommended}} ({{confidence}}){{/options}}{{/questions}}', /missing \{\{recommended\}\} \{\{confidence\}\}/],
    ['<!-- only comment -->', /template: empty/],
  ];
  for (const [tpl, pattern] of badTemplates) {
    assert.throws(
      () => layout(tpl),
      (e) => e instanceof BadInput && pattern.test(e.message),
      String(pattern),
    );
  }

  // CLI exit 2 checks.
  withTemp(({ dir, home, config, work }) => {
    writeAt(join(dir, 'bad.json'), '{"summary":');
    for (const [args, pattern] of [
      [[], /usage: node shape\.mts/],
      [['unknown'], /unknown subcommand "unknown"/],
      [['render', join(dir, 'bad.json')], /^shape: input file: /],
      [['render', join(dir, 'none.json')], /input file .*none\.json not found/],
      [['render', join(dir, 'bad.json'), '--bogus', '1'], /Unknown option '--bogus'/],
      [['resolve', 'extra-pos'], /unexpected argument "extra-pos"/],
    ]) {
      const r = runShape(args, { cwd: work, home, config });
      assert.equal(r.status, 2, `expected exit 2 for ${args.join(' ')}: ${r.stderr}`);
      assert.match(r.stderr, pattern);
    }
  });
});

test('values are literal (no recursive tag expansion), comments preserve content newlines, and __proto__ is safe', () => {
  const literalData = {
    summary: 'Keep {{answer}} and $& as is.',
    decisions: [],
    questions: [
      {
        question: 'Use literal {{n}}?',
        context: 'Two\n  lines   here.',
        recommended: 'yes',
        reason: 'Literal $1 stays literal.',
        confidence: 'high',
      },
    ],
  };
  assert.equal(
    render(parseShapeInput(literalData), `{{summary}}\n{{#questions}}{{context}} ${SHORT_Q}\n{{/questions}}`),
    'Keep {{answer}} and $& as is.\nTwo lines here. 1 Use literal {{n}}? -> yes (high)\n',
  );

  // __proto__ as option key stays an ordinary option.
  const protoJson = '{"summary":"S.","questions":[{"question":"Q?","context":"C.","options":{"__proto__":"first","keep":"second"},"recommended":"__proto__","reason":"R.","confidence":"high"}]}';
  assert.equal(
    render(parseShapeInput(JSON.parse(protoJson)), `{{#questions}}${SHORT_Q}{{/questions}}`).trim(),
    '1 Q? __proto__=first keep=second -> __proto__ (high)',
  );

  // Inline HTML comment keeps the trailing newline of content lines.
  const commented = `## Status <!-- shown first -->\n{{summary}}\n  <!-- one\n  line -->\n{{#questions}}\n${SHORT_Q}\n{{/questions}}`;
  assert.equal(
    render(parseShapeInput(RENDER_ONLY_INPUT), commented),
    `## Status\n${RENDER_ONLY_INPUT.summary}\n1 Keep --out flag name? yes=Keep --out no=Rename to --output -> yes (high)\n2 Default timeout seconds? -> 30 (low)\n`,
  );
});
