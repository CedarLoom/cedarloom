// Issue labels of backlog and refine: the tracker commands that change them, and the rules of the risk label.
// The risk label's commands are printed, never run here: the session runs them, so a guard on its commands sees each one.
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { shown } from '@cedarloom/shared/prose';
import { RISKS, type Risk, storedRisk } from '@cedarloom/shared/ranks';
import { cedarLoomJson, detectCedarLoom } from './detect.mts';
import type { DetectOptions } from './detect.mts';
import { BadInput, readRegularFile, readyCheck } from './ready-check.mts';

const LABEL_TRACKERS = ['gh', 'glab', 'tea', 'fj', 'az', 'acli', 'cedarloom'] as const;
type LabelTracker = (typeof LABEL_TRACKERS)[number];

const DEFAULT_PREFIX = 'cl:risk:';
const CONFIG_TIMEOUT_MS = 10_000;
const REF = /^([A-Za-z0-9_][\w.-]*(?:\/(?!\.{1,2}[/#])[\w.][\w.-]*)+)#([1-9]\d*)$/;
const KEY = /^([A-Za-z][A-Za-z0-9_]{0,31})-([1-9]\d{0,9})$/;
// Control characters and bidi marks, which could rewrite what a terminal shows of a command.
const UNPRINTABLE = /[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const same = (x: string, y: string): boolean => x.toLowerCase() === y.toLowerCase();

export function normalizeLabels(raw: unknown): { readonly nodes: readonly { readonly name: string }[] } {
  const list = isObject(raw) ? raw['nodes'] : typeof raw === 'string' ? raw.split(/[;,]/) : raw;
  if (!Array.isArray(list)) return { nodes: [] };
  return {
    nodes: list
      .map((entry: unknown) => (isObject(entry) ? entry['name'] : entry))
      .filter((name): name is string => typeof name === 'string' && name.trim() !== '')
      .map((name) => ({ name: name.trim() })),
  };
}

function shellQuote(arg: string): string {
  return /^[\w:./=@+-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`;
}

export function formatCommand(program: string, args: readonly string[]): string {
  return [program, ...args].map(shellQuote).join(' ');
}

interface LabelCall {
  readonly program: string;
  readonly args: readonly string[];
  /** The request body, where the args name `-` as its file. */
  readonly stdin?: string;
}

// One command that adds and removes labels. `current` holds the issue's labels: Azure replaces all tags in one write, and
// the acli reference does not say whether --labels adds or replaces, so both get the full list; without it a placeholder.
// `rev` is the Azure revision `current` was read at: the write fails on any other, so it drops no tag set since.
export function labelCall(
  tracker: LabelTracker,
  repo: string,
  issue: string,
  add: readonly string[],
  remove: readonly string[],
  current?: readonly string[],
  rev?: number,
): LabelCall {
  const each = (flag: string, names: readonly string[]) => names.flatMap((name) => [flag, name]);
  const joined = (flag: string, names: readonly string[]) => (names.length ? [flag, names.join(',')] : []);
  const kept = (current ?? []).filter((name) => !remove.some((r) => same(r, name)));
  const merged = [...kept, ...add.filter((name) => !kept.some((k) => same(k, name)))];
  const changes = [...add.map((l) => `+${l}`), ...remove.map((l) => `-${l}`)].join(', ');
  switch (tracker) {
    case 'gh':
      return { program: 'gh', args: ['issue', 'edit', issue, '-R', repo, ...each('--add-label', add), ...each('--remove-label', remove)] };
    case 'glab':
      return { program: 'glab', args: ['issue', 'update', issue, '--repo', repo, ...joined('--label', add), ...joined('--unlabel', remove)] };
    case 'tea':
      return { program: 'tea', args: ['issues', 'edit', issue, '--repo', repo, ...joined('--add-labels', add), ...joined('--remove-labels', remove)] };
    case 'fj':
      return { program: 'fj', args: ['issue', 'edit', `${repo}#${issue}`, 'labels', ...each('--add', add), ...each('--rm', remove)] };
    case 'az': {
      if (current !== undefined && rev === undefined) throw new BadInput('the Azure work item was read without its rev, which the write needs to keep newer tags');
      const [org = '', project = ''] = repo.split('/');
      return {
        program: 'az',
        // `az boards work-item update` takes no revision to test.
        args: [
          'devops', 'invoke', '--area', 'wit', '--resource', 'workItems', '--route-parameters', `project=${project}`, `id=${issue}`,
          '--org', `https://dev.azure.com/${org}`, '--http-method', 'PATCH', '--media-type', 'application/json-patch+json',
          '--api-version', '7.1', '--in-file', '-', '--output', 'json',
        ],
        stdin: JSON.stringify([
          { op: 'test', path: '/rev', value: rev ?? '<live rev>' },
          { op: current?.length === 0 ? 'add' : 'replace', path: '/fields/System.Tags', value: current === undefined ? `<merged with live tags: ${changes}>` : merged.join('; ') },
        ]),
      };
    }
    case 'acli': {
      const labels = current === undefined ? `<merged with live labels: ${changes}>` : merged.join(',');
      return {
        program: 'acli',
        args: ['jira', 'workitem', 'edit', '--key', `${repo}-${issue}`, ...(add.length ? ['--labels', labels] : []), ...joined('--remove-labels', remove)],
      };
    }
    case 'cedarloom':
      return {
        program: 'cedarloom',
        args: ['issue', 'edit', repo.includes('/') ? `${repo}#${issue}` : `${repo}-${issue}`, ...each('--add-label', add), ...each('--remove-label', remove)],
      };
  }
}

// Attaches a GitLab label by its id: `glab issue update --label` takes names and creates one that is gone.
function glabAttach(repo: string, issue: string, id: string): LabelCall {
  const input = `projectPath: ${JSON.stringify(repo)}, iid: ${JSON.stringify(issue)}, addLabelIds: [${JSON.stringify(id)}]`;
  return { program: 'glab', args: ['api', 'graphql', '-f', `query=mutation { updateIssue(input: { ${input} }) { errors issue { labels { nodes { title } } } } }`] };
}

// The prefix of the risk labels (`labels.risk` of the CedarLoom config, else the default) and whether CedarLoom is active.
export function riskPrefix(options: DetectOptions = {}): { readonly prefix: string; readonly active: boolean } {
  if (!detectCedarLoom(options)) {
    if ((options.env ?? process.env)['CEDARLOOM_ACTIVE'] === '1') throw new BadInput('CedarLoom is active, but cedarloom capabilities --json failed, so the prefix of the risk labels is unknown');
    return { prefix: DEFAULT_PREFIX, active: false };
  }
  const config = cedarLoomJson(['config', 'show', '--json'], { ...options, timeoutMs: CONFIG_TIMEOUT_MS });
  if (config === null) throw new BadInput('cedarloom config show --json failed, so the prefix of the risk labels is unknown');
  const labels = config['labels'];
  const risk = isObject(labels) ? labels['risk'] : undefined;
  if (typeof risk === 'string' && risk.trim() !== '' && !risk.includes(',') && !UNPRINTABLE.test(risk)) return { prefix: `${risk}:`, active: true };
  process.stderr.write(`cedarloom config show --json: no labels.risk, so the risk labels start with ${DEFAULT_PREFIX}\n`);
  return { prefix: DEFAULT_PREFIX, active: true };
}

// Labels set before the four levels still count, at the level that replaced their class, until a new one replaces them.
const levelOf = (name: string, prefix: string): number =>
  RISKS.findIndex((level) => same(name.slice(0, prefix.length), prefix) && storedRisk(name.slice(prefix.length).toLowerCase()) === level);
const isRiskLabel = (name: string, prefix: string): boolean => levelOf(name, prefix) >= 0;
// Whether a label name a CLI gets sets a risk label, also inside a list or quotes the CLI would take apart. A `;` parts
// Azure tags, but CedarLoom also allows one in a prefix.
export const namesRiskLabel = (text: string, prefix: string = DEFAULT_PREFIX): boolean => {
  const clean = (name: string) => name.replace(/["'\p{Cf}]/gu, '').trim();
  return text.split(/[,\p{Cc}]/u).some((name) => [name, ...name.split(';')].some((part) => isRiskLabel(clean(part), clean(prefix))));
};

interface RiskLabelPlan {
  /** The label the issue ends up with; null where the repository has none of the class. */
  readonly label: string | null;
  readonly add: readonly string[];
  readonly remove: readonly string[];
  /** Whether the issue carries a class above the text's, which only the user lowers. */
  readonly lowers: boolean;
  /** The label that would lower it; null where the repository has none of the class. */
  readonly lower: string | null;
}

// One risk label per issue, never lowered. `repo` holds the repository's labels, null where any class's label may be used.
function planRiskLabel(risk: Risk, prefix: string, ticket: readonly string[], repo: readonly string[] | null): RiskLabelPlan {
  const carried = ticket.filter((name) => isRiskLabel(name, prefix));
  const highest = RISKS[Math.max(...carried.map((name) => levelOf(name, prefix)))];
  const lowers = highest !== undefined && RISKS.indexOf(highest) > RISKS.indexOf(risk);
  const usable = (level: Risk): string | null =>
    [...carried, ...(repo ?? [])].find((name) => same(name, `${prefix}${level}`)) ?? (repo === null ? `${prefix}${level}` : null);
  const label = usable(lowers ? highest : risk);
  return {
    label,
    add: label === null || carried.includes(label) ? [] : [label],
    remove: label === null ? [] : carried.filter((name) => name !== label),
    lowers,
    lower: lowers ? usable(risk) : null,
  };
}

const names = (raw: unknown): string[] => normalizeLabels(raw).nodes.map((node) => node.name);

// The labels in the JSON a tracker prints for one ticket; null where it holds no label field.
export function ticketLabels(value: unknown): string[] | null {
  if (!isObject(value)) return null;
  if ('labels' in value) return names(value['labels']);
  const fields = isObject(value['fields']) ? value['fields'] : {};
  if ('labels' in fields) return names(fields['labels']);
  // Azure leaves System.Tags out of a work item without tags.
  return 'System.Tags' in fields || 'System.Title' in fields ? names(fields['System.Tags']) : null;
}

// The labels in the JSON a tracker prints for a label list, or for a search of tickets that carry one.
function listedLabels(value: unknown): string[] | null {
  const list = isObject(value) ? (value['value'] ?? value['issues']) : value;
  if (!Array.isArray(list)) return null;
  const found = list.map((entry: unknown) => (isObject(entry) && !('name' in entry) ? ticketLabels(entry) : names([entry])));
  return found.includes(null) ? null : found.flatMap((labels) => labels ?? []);
}

function readJson(file: string): unknown {
  const text = readRegularFile(file);
  try {
    return JSON.parse(text);
  } catch {
    throw new BadInput(`${file}: not JSON`);
  }
}

function readLabels(file: string, labelsOf: (value: unknown) => string[] | null, value: unknown = readJson(file)): string[] {
  const labels = labelsOf(value);
  if (labels === null) throw new BadInput(`${file}: holds no labels field (read it with its labels)`);
  return labels;
}

// What `ready-check --ticket <file>` adds to the check of the text: a missing risk label, or one below the Risk line.
export function riskLabelWarnings(risk: Risk | null, file: string): string[] {
  const ticket = readLabels(file, ticketLabels);
  if (risk === null) return [];
  let prefix: string;
  try {
    prefix = riskPrefix().prefix;
  } catch (e) {
    // The check of the text still counts.
    if (e instanceof BadInput) return [`risk label: not checked, ${e.message}`];
    throw e;
  }
  const carried = ticket.filter((name) => isRiskLabel(name, prefix));
  if (carried.length === 0) return [`risk label: none, the Risk line asks for ${prefix}${risk}`];
  const highest = Math.max(...carried.map((name) => levelOf(name, prefix)));
  const top = carried.find((name) => levelOf(name, prefix) === highest) ?? '';
  return highest < RISKS.indexOf(risk) ? [`risk label: ${top} is lower than the Risk line (${risk})`] : [];
}

function targetOf(ref: string, given: string | undefined, active: boolean): { readonly tracker: LabelTracker; readonly repo: string; readonly issue: string } {
  const [, repo, issue] = REF.exec(ref) ?? KEY.exec(ref) ?? [];
  if (!repo || !issue) throw new BadInput(`--issue ${shown(ref)}: expected owner/repo#n or KEY-n`);
  const tracker = given === undefined ? undefined : LABEL_TRACKERS.find((name) => name === given);
  if (given !== undefined && tracker === undefined) throw new BadInput(`unknown tracker ${shown(given)}: expected one of ${LABEL_TRACKERS.join(', ')}`);
  if (active && tracker !== undefined && tracker !== 'cedarloom') throw new BadInput('CedarLoom is active and writes the label itself: leave out --tracker');
  const depth = repo.split('/').length;
  const picked = tracker ?? (active ? 'cedarloom' : undefined);
  // Every host takes owner/repo#n, and Jira and Linear both KEY-n: a guess could write to another ticket of that name.
  if (picked === undefined) throw new BadInput(`--issue ${shown(ref)} needs --tracker, one of ${LABEL_TRACKERS.join(', ')} (CedarLoom was not found: where it is active, report that instead)`);
  if (picked !== 'cedarloom' && (picked === 'acli') !== (depth === 1)) throw new BadInput(`--issue ${shown(ref)} is no ${picked} reference`);
  return { tracker: picked, repo, issue };
}

export const RISK_LABEL_USAGE = 'risk-label <body file> [--ticket <json file>] [--repo-labels <json file>] [--issue <owner/repo#n | KEY-n>] [--tracker <name>]';

// `risk-label`: prints the risk label of the body's Risk line and, with --issue, the commands that set it. Returns the exit code.
export function riskLabelCommand(argv: readonly string[], print: (line: string) => void): number {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: { ticket: { type: 'string' }, 'repo-labels': { type: 'string' }, issue: { type: 'string' }, tracker: { type: 'string' } },
  });
  const [file] = positionals;
  if (file === undefined || positionals.length > 1) throw new BadInput(`usage: ${RISK_LABEL_USAGE}`);
  if (values.issue !== undefined && values.ticket === undefined) throw new BadInput('--issue needs --ticket, the issue as it is now, so no higher label is missed');
  const risk = readyCheck(readRegularFile(file)).risk?.level;
  if (risk === undefined) throw new BadInput(`${file}: no Risk line that names ${RISKS.join(', ')}`);

  const { prefix, active } = riskPrefix();
  const target = values.issue === undefined ? null : targetOf(values.issue, values.tracker, active);
  const view = values.ticket === undefined ? null : readJson(values.ticket);
  const ticket = values.ticket === undefined ? [] : readLabels(values.ticket, ticketLabels, view);
  const rev = isObject(view) && typeof view['rev'] === 'number' ? view['rev'] : undefined;
  const list = values['repo-labels'] === undefined ? null : readJson(values['repo-labels']);
  const listed = values['repo-labels'] === undefined ? null : readLabels(values['repo-labels'], listedLabels, list);
  const attach = (repo: string, issue: string, name: string): LabelCall => {
    const entry = Array.isArray(list) ? list.find((label: unknown) => isObject(label) && label['name'] === name) : undefined;
    const id: unknown = isObject(entry) ? entry['id'] : undefined;
    if (typeof id !== 'number') throw new BadInput(`${values['repo-labels'] ?? '--repo-labels'}: holds no id of the label ${shown(name)} (read it with glab api)`);
    return glabAttach(repo, issue, String(id));
  };
  // Jira and Linear list no labels for a session, so there CedarLoom's own label names count as present.
  const unlisted = active && (target === null || !target.repo.includes('/'));
  const plan = planRiskLabel(risk, prefix, ticket, listed ?? (unlisted ? null : []));
  const why = listed === null ? 'the labels of the repository were not read (--repo-labels)' : `the repository has no label ${prefix}${risk}`;
  if (plan.label === null) {
    const kept = ticket.filter((name) => isRiskLabel(name, prefix));
    print(`risk label: none set, ${kept.length ? `the issue keeps ${kept.join(', ')}` : 'the Risk line stands alone'}: ${why}`);
    return 0;
  }

  // Adding comes first, in a command of its own: a refused removal then leaves the higher label, which counts, in place.
  const commands = (add: readonly string[], remove: readonly string[], use: string): string[] => {
    if (target === null || add.length + remove.length === 0) return [];
    const single = target.tracker === 'az' || add.length === 0 || remove.length === 0;
    const steps: (readonly [readonly string[], readonly string[]])[] = single ? [[add, remove]] : [[add, []], [[], remove]];
    const live = ticket.filter((name) => !remove.includes(name));
    return steps.map(([a, r]) => {
      const [first] = a;
      const call = target.tracker === 'glab' && first !== undefined
        ? attach(target.repo, target.issue, first)
        : labelCall(target.tracker, target.repo, target.issue, a, r, live, rev);
      // az reads a request body from a file only; it goes beside the ticket file, one per use.
      const body = `${resolve(values.ticket ?? '')}.${use}.json`;
      const line = `${formatCommand(call.program, call.stdin === undefined ? call.args : call.args.map((arg) => (arg === '-' ? body : arg)))}${call.stdin === undefined ? '' : `\n  with ${call.stdin}`}`;
      if (UNPRINTABLE.test(line.replace('\n', ''))) throw new BadInput('a label of the issue holds a control character: set the risk label by hand');
      if (call.stdin !== undefined) writeFileSync(body, call.stdin);
      return line;
    });
  };

  const writes = commands(plan.add, plan.remove, 'run');
  print(`risk label: ${plan.label}${plan.add.length ? '' : ' (already set)'}${plan.remove.length ? `, replaces ${plan.remove.join(', ')}` : ''}`);
  for (const line of writes) print(`run: ${line}`);
  if (writes.length) print('Run them in this order. If one is refused, stop there, give the user that exact command and each one after it, and go on with the other work. Write the label no other way.');
  if (plan.lowers) {
    print(`propose only: the Risk line says ${risk}, below the label. Only the user lowers it${plan.lower === null ? `, and ${why}` : ` to ${plan.lower}`}.`);
    const { lower } = plan;
    const others = ticket.filter((name) => isRiskLabel(name, prefix) && name !== lower);
    if (lower !== null) for (const line of commands(ticket.includes(lower) ? [] : [lower], others, 'user')) print(`user: ${line}`);
  }
  return 0;
}
