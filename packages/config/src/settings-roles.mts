// Roles and grades: the models of each role (models), the agents a grade runs on (agents) and the grade table (grades).
import { refusal } from '@cedarloom/contracts/names';
import { agent } from '@cedarloom/hosts/agent/contract';
import { EFFORTS, FABLE, rank } from '@cedarloom/hosts/claude';
import { AGENTS, type Agent, DEFAULT_AGENT, HOSTS } from '@cedarloom/hosts/registry';
import { type Risk, RISKS, SIZES } from '@cedarloom/shared/ranks';
import { MODEL_ROLES, type ModelFloor, MONITOR_ROLES } from './flow.mts';
import { onlyInLowerLevel, sameModel } from './model-pick.mts';
import { COMMAND, type Effect, entries, fields, inCode, isObject, type Layer, type Layers, named, pattern, Refused, type Schema, unknownKeys } from './values.mts';

// A role's grade, weakest first: the grade table maps each to a model and effort per agent.
export const GRADES = ['fast', 'standard', 'frontier'] as const;
const ROLES = [...MODEL_ROLES, 'fableFallback'] as const;
// The roles of one grade or candidate list; review holds a list of reviewers, verify is optional (derives from review when unset),
// and fableFallback is "wait" or one candidate.
export const LIST_ROLES = ['build', 'light', ...MONITOR_ROLES] as const;
// An open model in OpenCode's grade rows: its Hugging Face repo id, owner/name.
const OPEN_MODEL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}\/[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;
// A build candidate's citation of the bench run that chose it for its size: one line of 1 to 200 characters.
const BENCH = /^(?=.*\S)[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,200}$/u;

type ListRole = (typeof LIST_ROLES)[number];
// A model on an agent; an Antigravity candidate has no effort, its slug names it, and an OpenCode one's effort is an optional variant. run, on a reviewer's Codex candidate, is the command
// line that reads the brief and the diff on stdin and prints its findings.
export type Candidate = { agent: Agent; model: string; effort?: string; run?: string[] };
// The sizes a model candidate is benched at; a ticket's size L is not one of them.
type Size = Exclude<(typeof SIZES)[number], 'L'>;
const BENCH_SIZES = SIZES.filter((s): s is Size => s !== 'L');
// A build candidate for the issues of one size, with the bench run that chose it.
type Sized = Candidate & { size: Size; bench: string };
export type Grade = (typeof GRADES)[number];
type Row = { model: string; effort?: string };
// A role's effort as its grade names it: a step starts at low and moves one effort up, to high at most; low and high are equal for one effort.
type EffortRange = { low: string; high: string };
// Per agent, each grade's model and effort. Antigravity's grade lists its models instead, each a candidate of its own that a pick scores
// against its own quota group of `agy usage`. OpenCode's lists open models, each by its Hugging Face repo id, which a pick runs on the
// route it finds (rowsOn).
export type Grades = { [A in Agent]?: Record<Grade, A extends 'opencode' | 'antigravity' ? Row[] : Row> };
// A role named by a grade keeps it beside its candidates, one per agent of the user config's agents. sized: build's candidates for one
// issue size each, kept out of candidates (buildFor).
// byRisk: true when this role came from a per-risk-level map (models.build.<risk>, models.review.<risk>, models.verify.<risk>).
// shadowed: a reviewer a later layer (owner, local or project) sets too, which the list keeps once.
export type Role = { grade?: Grade; effort?: EffortRange; candidates: Candidate[]; layer: Layer; sized?: Sized[]; byRisk?: true; shadowed?: true };
// One reviewer as resolved: a grade or candidate list, or a command with its run line: a shell line that pipes review.txt of the
// folder it runs in into sh -c, so a $(cat) in the command reads the brief and never the session's terminal. Without the file the
// line exits 1 before the command runs, so a reviewer never reviews an empty brief.
export type Reviewer = Role | { command: string; run: string; layer: Layer; byRisk?: true; shadowed?: true };
type ModelLevels = { build: Record<Risk, Role>; review: Record<Risk, Reviewer[]>; verify: Record<Risk, Role> };
export type RoleSettings = {
  agents: Agent[];
  grades: Grades;
  models: Record<ListRole, Role> & { review: Reviewer[]; verify?: Role; levels: ModelLevels; fableFallback: 'wait' | Candidate };
  verifier: Candidate;
};
export const ROLE_EFFECTS: Record<string, Effect[]> = { models: ['security'], agents: ['security'] };

// Whether an agent's models have a rank, which a floor and a project config need: Claude's alone.
const ranked = (agent: Agent) => HOSTS[agent].rank !== null;
const isGrade = (v: unknown): v is Grade => GRADES.includes(v as Grade);
// A role names its grade alone, or with an effort or an effort range: { "grade": "frontier", "effort": ["medium", "high"] }.
type GradeEffort = { grade: Grade; effort: string | [string, string] };
const isSpec = (v: unknown): v is GradeEffort => isObject(v) && 'grade' in v;
const isGraded = (v: unknown): v is Grade | GradeEffort => isGrade(v) || isSpec(v);
const gradeOf = (v: Grade | GradeEffort): Grade => (isGrade(v) ? v : v.grade);
const rangeOf = (v: Grade | GradeEffort): EffortRange | undefined => {
  if (isGrade(v)) return undefined;
  const [low = '', high = low] = [v.effort].flat();
  return { low, high };
};
const GRADE_RULE = `a grade (${GRADES.join(', ')})`;

// The errors of a role's grade at path: a grade, or { grade, effort } whose effort is one of EFFORTS or a range [low, high], low first.
function specErrors(value: Grade | GradeEffort, path: string): string[] {
  if (isGrade(value)) return [];
  const bad = unknownKeys(value, path, ['grade', 'effort']);
  if (bad.length) return bad;
  const { grade, effort } = value as Record<string, unknown>;
  const found = isGrade(grade) ? [] : [`${path}.grade: must be one of ${GRADES.join(', ')}`];
  const named = (e: unknown) => EFFORTS.includes(e as string);
  if (!Array.isArray(effort)) return named(effort) ? found : [...found, `${path}.effort: must be one of ${EFFORTS.join(', ')}, or a range [low, high] of them`];
  if (effort.length !== 2 || !effort.every(named)) return [...found, `${path}.effort: a range is [low, high], each one of ${EFFORTS.join(', ')}`];
  return EFFORTS.indexOf(effort[0] as string) > EFFORTS.indexOf(effort[1] as string) ? [...found, `${path}.effort: the range ${effort.join(' to ')} is inverted, name the lower effort first`] : found;
}

// The errors of a review role at path: a grade, or a non-empty list of reviewers, each a grade, a candidate list or { command }. A
// project config adds Claude reviewers only, so a cloned repository neither runs a command nor sends code to an agent the owner did not
// choose.
function reviewErrors(value: unknown, path: string, inProject: boolean, ignored?: string[]): string[] {
  if (isGraded(value)) return specErrors(value, path);
  if (!Array.isArray(value) || !value.length) return [`${path}: must be ${GRADE_RULE} or a non-empty list of reviewers, each a grade, a candidate list or { command }`];
  const found: string[] = [];
  for (const [i, entry] of value.entries()) {
    const at = `${path}[${i}]`;
    if (isGraded(entry)) { found.push(...specErrors(entry, at)); continue; }
    if (Array.isArray(entry)) { found.push(...candidateErrors(entry, at, inProject, ignored)); continue; }
    if (!isObject(entry) || entry['command'] === undefined) { found.push(`${at}: must be ${GRADE_RULE}, a candidate list or { command }`); continue; }
    found.push(...unknownKeys(entry, at, ['command']));
    if (!(typeof entry['command'] === 'string' && COMMAND.test(entry['command']))) found.push(`${at}.command: must be a command line of 1 to 1000 characters, not only spaces, without a control character`);
    if (inProject) found.push(`${at}.command: a project config adds Claude reviewers only, set it in the user or local config`);
  }
  return found;
}

// The errors of one model on agent at path: a candidate { agent, model, effort }, or a grade table row without agent.
export function modelOnAgent(agent: Agent, entry: Record<string, unknown>, at: string, row = false, ignored?: string[]): string[] {
  const rules = HOSTS[agent].candidate;
  const bad = unknownKeys(entry, at, [...(row ? [] : ['agent']), 'model', ...(rules.effort ? ['effort'] : [])], ignored);
  if (bad.length) return bad;
  return [...rules.model(entry['model']).map((e) => `${at}.model: ${e}`), ...(rules.effort?.(entry['effort']) ?? []).map((e) => `${at}.effort: ${e}`)];
}

// The errors of a build candidate's size and bench at at.
function sizeErrors(size: unknown, bench: unknown, at: string): string[] {
  if (size === undefined) return bench === undefined ? [] : [`${at}.bench: cites the bench run of a size's candidate, set size`];
  return [
    ...(BENCH_SIZES.includes(size as Size) ? [] : [`${at}.size: must be one of ${BENCH_SIZES.join(', ')}`]),
    ...(typeof bench === 'string' && BENCH.test(bench) ? [] : [`${at}.bench: must cite the bench run that chose the candidate for its size, one line of 1 to 200 characters`]),
  ];
}

// The errors of a candidate list at path: a non-empty list of { agent, model, effort }, first one first. A project config names
// Claude candidates only: another agent's model names have no rank, and a cloned repository must not send code to an agent the owner
// did not choose. sized (build's list) also takes { size, bench } on a candidate for the issues of that size, the bench run that
// chose it cited, and needs a candidate without size, which every other issue starts on.
export function candidateErrors(value: unknown, path: string, inProject: boolean, ignored?: string[], graded = true, sized = false): string[] {
  if (!Array.isArray(value) || !value.length) return [`${path}: must be ${graded ? `${GRADE_RULE} or ` : ''}a non-empty list of candidates { agent, model, effort }`];
  const found: string[] = [];
  for (const [i, given] of value.entries()) {
    const at = `${path}[${i}]`;
    if (!isObject(given)) { found.push(`${at}: must be an object`); continue; }
    // Another role's size or bench is an unknown key of its candidate (modelOnAgent).
    const { size, bench, ...rest } = given;
    const entry = sized ? rest : given;
    if (sized) found.push(...sizeErrors(size, bench, at));
    const agent = entry['agent'];
    const unknown = refusal('agent', agent);
    if (unknown) { found.push(`${at}.${unknown}`); continue; }
    if (inProject && !ranked(agent as Agent)) { found.push(`${at}.agent: a project config names Claude candidates only, set it in the user or local config`); continue; }
    found.push(...modelOnAgent(agent as Agent, entry, at, false, ignored));
  }
  if (sized && value.every((c) => isObject(c) && c['size'] !== undefined)) found.push(`${path}: needs a candidate without size, which the issues of every other size start on`);
  return found;
}

// The errors of a single candidate object at path (fableFallback).
function singleCandidateErrors(value: unknown, path: string, inProject: boolean, ignored?: string[]): string[] {
  if (!isObject(value)) return [`${path}: must be "wait" or a candidate { agent, model, effort }`];
  const agent = value['agent'];
  const unknown = refusal('agent', agent);
  if (unknown) return [`${path}.${unknown}`];
  if (inProject && !ranked(agent as Agent)) return [`${path}.agent: a project config names Claude candidates only, set it in the user or local config`];
  return modelOnAgent(agent as Agent, value, path, false, ignored);
}

// The errors of a per-risk-level map or flat value at path: when value is an object, each key must be a risk class (RISKS), at least one present, and each entry passes checkEntry. A bare candidate object ({ agent, model }) falls
// through to checkEntry so the error names the expected grade or list form.
function riskRoleErrors(value: unknown, path: string, ignored: string[] | undefined, checkEntry: (entry: unknown, at: string) => string[]): string[] {
  if (!isObject(value) || isSpec(value)) return checkEntry(value, path);
  const present = entries(value).filter(([k]) => (RISKS as readonly string[]).includes(k));
  if (!present.length && ('agent' in value || 'model' in value)) return checkEntry(value, path);
  const bad = unknownKeys(value, path, [...RISKS], ignored);
  if (!bad.length && !present.length) return [`${path}: must set at least one risk level (${RISKS.join(', ')})`];
  return [...bad, ...present.flatMap(([risk, entry]) => checkEntry(entry, `${path}.${risk}`))];
}

// The errors of one models section at path, each "<path>...: <rule>"; inProject applies the project config's agent rule, ignored
// takes its unknown keys (unknownKeys).
export function modelErrors(models: unknown, path: string, inProject = false, ignored?: string[]): string[] {
  const found = unknownKeys(models, path, [...ROLES], ignored);
  if (!isObject(models)) return found;
  if (models['review'] !== undefined) found.push(...riskRoleErrors(models['review'], `${path}.review`, ignored, (e, at) => reviewErrors(e, at, inProject, ignored)));
  if (models['build'] !== undefined) found.push(...riskRoleErrors(models['build'], `${path}.build`, ignored, (e, at) => (isGraded(e) ? specErrors(e, at) : candidateErrors(e, at, inProject, ignored, true, true))));
  if (models['verify'] !== undefined) found.push(...riskRoleErrors(models['verify'], `${path}.verify`, ignored, (e, at) => (isGraded(e) ? specErrors(e, at) : candidateErrors(e, at, inProject, ignored, true, false))));
  for (const role of LIST_ROLES.filter((r) => r !== 'build')) if (models[role] !== undefined) found.push(...(isGraded(models[role]) ? specErrors(models[role], `${path}.${role}`) : candidateErrors(models[role], `${path}.${role}`, inProject, ignored, true, false)));
  if (models['fableFallback'] !== undefined) {
    if (inProject) found.push(`${path}.fableFallback: a project config may not set it, as it spends this machine's usage; set it in the user or local config`);
    else if (models['fableFallback'] !== 'wait') found.push(...singleCandidateErrors(models['fableFallback'], `${path}.fableFallback`, false, ignored));
  }
  if (inProject) for (const role of MONITOR_ROLES) if (models[role] !== undefined) found.push(`${path}.${role}: a project config may not set it, as it spends this machine's usage; set it in the user or local config`);
  return found;
}

// The errors of OpenCode's grade at at: a non-empty list of { model }, each an open model's Hugging Face repo id.
function openErrors(row: unknown, at: string): string[] {
  if (!Array.isArray(row) || !row.length) return [`${at}: must be a non-empty list of open models { model }`];
  return row.flatMap((entry, i) => {
    const bad = unknownKeys(entry, `${at}[${i}]`, ['model']);
    if (bad.length || !isObject(entry)) return bad;
    return typeof entry['model'] === 'string' && OPEN_MODEL.test(entry['model']) ? [] : [`${at}[${i}].model: must be a Hugging Face repo id, owner/name of letters, digits, ., _ and -`];
  });
}

// The errors of the user config's grade table at path: per agent, per grade, the row { model, effort } that replaces the default's;
// Antigravity's, the list of its models { model }; OpenCode's, the list of open models.
export function gradeErrors(grades: unknown, path: string): string[] {
  const bad = unknownKeys(grades, path, [...AGENTS]);
  if (bad.length || !isObject(grades)) return bad;
  return entries(grades).flatMap(([agent, rows]) => {
    const badRows = unknownKeys(rows, `${path}.${agent}`, [...GRADES]);
    if (badRows.length || !isObject(rows)) return badRows;
    return entries(rows).flatMap(([grade, row]) => {
      const at = `${path}.${agent}.${grade}`;
      const form = HOSTS[agent as Agent].grade;
      if (form === 'openModels') return openErrors(row, at);
      if (form === 'models') {
        if (!Array.isArray(row) || !row.length) return [`${at}: must be a non-empty list of models { model }`];
        return row.flatMap((entry, i) => (isObject(entry) ? modelOnAgent(agent as Agent, entry, `${at}[${i}]`, true) : [`${at}[${i}]: must be an object { model }`]));
      }
      if (!isObject(row)) return [`${at}: must be an object { model, effort }`];
      return modelOnAgent(agent as Agent, row, at, true);
    });
  });
}

// The errors of the user config's agents at path: the agents a grade names, in order. The defaults hold a row of every grade on each.
export function agentsErrors(agents: unknown, path: string): string[] {
  return Array.isArray(agents) && agents.every((h) => AGENTS.includes(h)) && new Set(agents).size === agents.length && agents.includes(DEFAULT_AGENT) ? [] : [`${path}: must be a list of agents from ${AGENTS.join(', ')}, each once, claude among them`];
}

// The grade table: the defaults', each row the user config sets replacing its own.
export function gradeTable(defaults: Grades, user: unknown): Grades {
  const table: Grades = structuredClone(defaults);
  for (const [agent, rows] of entries(isObject(user) ? user : {})) (table as Record<string, object>)[agent] = { ...table[agent as Agent], ...(rows as object) };
  return table;
}

// A grade's rows on agent: Antigravity's and OpenCode's list, else its one row; none where the agent has no row.
export const rowsOf = (table: Grades, agent: Agent, grade: Grade): Row[] => {
  const row = table[agent]?.[grade];
  return row === undefined ? [] : Array.isArray(row) ? row : [row];
};

// The candidates a grade names: its rows on each agent, in the order of agents. OpenCode's grade names none: a session there runs the
// open model a route takes when it starts (rowsOn).
const graded = (grade: Grade, agents: Agent[], table: Grades): Candidate[] => agents.flatMap((agent) => (HOSTS[agent].grade === 'openModels' ? [] : rowsOf(table, agent, grade).map((row) => ({ ...row, agent }))));

// Each candidate of a checked models section at path, with its key path; a grade names none.
export function candidatesOf(models: unknown, path: string): [string, Candidate][] {
  const section = models as Record<string, unknown>;
  const out: [string, Candidate][] = [];
  const pushList = (at: string, list: unknown) => {
    if (Array.isArray(list)) for (const [i, c] of list.entries()) out.push([`${at}[${i}]`, c as Candidate]);
  };
  const pushReview = (at: string, value: unknown) => {
    if (Array.isArray(value)) for (const [i, entry] of value.entries()) if (Array.isArray(entry)) pushList(`${at}[${i}]`, entry);
  };
  for (const role of ['build', 'verify'] as const) {
    const v = section[role];
    if (isObject(v) && !isSpec(v)) for (const [risk, entry] of entries(v)) pushList(`${path}.${role}.${risk}`, entry);
    else pushList(`${path}.${role}`, v);
  }
  const rev = section['review'];
  if (isObject(rev) && !isSpec(rev)) for (const [risk, entry] of entries(rev)) pushReview(`${path}.review.${risk}`, entry);
  else pushReview(`${path}.review`, rev);
  for (const role of LIST_ROLES.filter((r) => r !== 'build')) pushList(`${path}.${role}`, section[role]);
  if (isObject(section['fableFallback'])) out.push([`${path}.fableFallback`, section['fableFallback'] as Candidate]);
  return out;
}

const firstClaude = (list: Candidate[]) => list.find((c) => ranked(c.agent));
// The floor of each model role a project flow template's step may run on (packages/config/src/flow-checks.mts verifyProjectModels): the role's strongest Claude
// candidate over the risk classes, a review role's over its reviewers, as a template's step runs in every class. A role with no Claude
// candidate has none.
export function modelFloors(models: RoleSettings['models']): ModelFloor {
  const strongest = (list: (Candidate | undefined)[]) => list.reduce<Candidate | undefined>((a, b) => (b === undefined || (a !== undefined && rank(a) >= rank(b)) ? a : b), undefined);
  const claudeOf = (reviewers: Reviewer[]) => reviewers.flatMap((r) => ('candidates' in r ? r.candidates.filter((c) => ranked(c.agent)) : []));
  const floors = {
    build: strongest(RISKS.map((risk) => firstClaude(models.levels.build[risk].candidates))),
    review: strongest(RISKS.flatMap((risk) => claudeOf(models.levels.review[risk]))),
    verify: strongest(RISKS.map((risk) => firstClaude(models.levels.verify[risk].candidates))),
    light: firstClaude(models.light.candidates),
  };
  return Object.fromEntries(Object.entries(floors).filter(([, c]) => c !== undefined)) as ModelFloor;
}
export const described = (c: Candidate) => [c.agent, c.model, c.effort].filter(Boolean).join(' ');
// The build role an issue of size (its Size line, issue-text.mts size()) starts on: its size's candidates, else the role itself, whose
// candidates have no size.
export function buildFor<R extends { sized?: { size: string }[] }>(build: R, size: string | null): R | { candidates: NonNullable<R['sized']> } {
  const own = (build.sized ?? []).filter((c) => c.size === size) as NonNullable<R['sized']>;
  return own.length ? { candidates: own } : build;
}

// A grade's candidate at an effort, on an agent that takes one: Codex has no max and takes its highest. Antigravity's and OpenCode's models
// carry the effort in their name, so a role's effort leaves them as they are.
export function withEffort(c: Candidate, effort: string): Candidate {
  const { efforts } = HOSTS[c.agent];
  return efforts ? { ...c, effort: efforts.includes(effort) ? effort : efforts.at(-1)! } : c;
}

// A role's candidates one effort above the low end of its range, to the high end at most, where up; the role's own otherwise or where it names
// no range.
export function candidatesAt(role: { effort?: EffortRange; candidates: Candidate[] }, up: boolean): Candidate[] {
  const { effort, candidates } = role;
  if (!up || !effort) return candidates;
  const next = EFFORTS[Math.min(EFFORTS.indexOf(effort.low) + 1, EFFORTS.indexOf(effort.high))] ?? effort.high;
  return candidates.map((c) => (c.effort === withEffort(c, effort.low).effort ? withEffort(c, next) : c));
}
// A checked candidate as resolved; a reviewer's candidate gets its agent's run line, where the agent has one.
export function candidate({ agent: name, model, effort }: Candidate, reviews = false): Candidate {
  const run = reviews ? agent(name).reviewRun?.(model, effort) : undefined;
  return { agent: name, model, ...(effort === undefined ? {} : { effort }), ...(run ? { run } : {}) };
}

// The same candidates or command, whether a grade or a list names them, ignoring derived run lines; a grade includes the open models it lists (OpenCode's), which graded leaves out.
const reviewerKey = (r: Reviewer, agents: Agent[], grades: Grades) =>
  JSON.stringify('command' in r ? r.command : [r.candidates.map(({ agent: a, model, effort }) => ({ agent: a, model, effort })), agents.flatMap((a) => (r.grade && HOSTS[a].grade === 'openModels' ? rowsOf(grades, a, r.grade).map((row) => row.model) : []))]);
const sameReviewer = (a: Reviewer, b: Reviewer, agents: Agent[], grades: Grades) =>
  ('command' in a) === ('command' in b) && reviewerKey(a, agents, grades) === reviewerKey(b, agents, grades);

// The error's text for a list whose every candidate is skipped (skipped-candidates.mts).
export const HOLDS = 'every candidate is skipped, so CedarLoom starts no work on this list until it names another model';
const HOLDS_UNSIZED = 'every candidate without a size is skipped, so CedarLoom starts only work of the sizes this list still names, and no critical work or retry';

// The roles over the layers; errors: the values left out, as Resolved's (resolve.mts); emptied: the lists whose every candidate is
// skipped, each by its layer's entry of files.
export function resolveRoles({ found, user }: Layers, files: Partial<Record<Layer, string>>): { settings: RoleSettings; errors: string[]; emptied: string[] } {
  const agents = (user['agents'] as Agent[] | undefined) ?? [DEFAULT_AGENT];
  const grades = gradeTable(found[0]?.settings['grades'] as Grades, user['grades']);
  // A checked grade or candidate list as resolved: a grade names its rows on each agent; a reviewer's candidate gets its agent's run line;
  // a build candidate with a size goes to sized. Another role's size is a project config's ignored key (modelErrors).
  const resolved = (value: Grade | GradeEffort | (Candidate & Partial<Sized>)[], layer: Layer, reviews = false, build = false): Role => {
    if (isGraded(value)) {
      const effort = rangeOf(value);
      return { grade: gradeOf(value), ...(effort ? { effort } : {}), candidates: graded(gradeOf(value), agents, grades).map((c) => candidate(effort ? withEffort(c, effort.low) : c, reviews)), layer };
    }
    const sized = build ? value.flatMap((c) => (c.size === undefined ? [] : [{ ...candidate(c), size: c.size, bench: c.bench as string }])) : [];
    // A project config's Claude candidate gets no run line, so on another agent's session a cloned repository never spawns claude -p.
    return { candidates: value.filter((c) => !build || c.size === undefined).map((c) => candidate(c, reviews && layer !== 'project')), layer, ...(sized.length ? { sized } : {}) };
  };
  const reviewer = (entry: Grade | GradeEffort | Candidate[] | { command: string }, layer: Layer): Reviewer =>
    isGraded(entry) || Array.isArray(entry) ? resolved(entry, layer, true) : { command: entry.command, run: `test -r review.txt && cat review.txt | sh -c '${entry.command.replaceAll("'", "'\\''")}'`, layer };
  const label = (c: Candidate, grade?: Grade) => (grade ? `${grade} (${c.model} ${c.effort})` : `${c.model} ${c.effort}`);
  const models: Partial<RoleSettings['models']> = {};
  // Per role, the first Claude candidate of the last layer that names one: a layer naming another agent only keeps the floor before it.
  type Floor = { c: Candidate; name: string; layer: Layer };
  const floors: Partial<Record<ListRole, Floor>> = {};
  const buildLevels = {} as Record<Risk, Role>;
  const buildFloors: Partial<Record<Risk, Floor>> = {};
  const verifyLevels: Partial<Record<Risk, Role>> = {};
  const verifyFloors: Partial<Record<Risk, Floor>> = {};
  const reviewLevels: Record<Risk, Reviewer[]> = { low: [], medium: [], high: [], critical: [] };
  const reviewDefaults: Record<Risk, Candidate[]> = { low: [], medium: [], high: [], critical: [] };
  let fableFallback: 'wait' | Candidate = 'wait';
  let fableFallbackAt: { path: string; at: string; layer: Layer } | null = null;
  const claudeOf = (list: Reviewer[]) => list.flatMap((r) => ('candidates' in r ? r.candidates.filter((c) => ranked(c.agent)).map((c) => ({ c, layer: r.layer })) : []));
  const low: string[] = [];
  const lowLayers: Layer[] = [];
  const keptStricter: string[] = [];
  const applyListRole = (
    target: Partial<Record<Risk, Role>>,
    targetFloors: Partial<Record<Risk, Floor>>,
    roleName: 'build' | 'verify',
    raw: unknown,
    layer: Layer,
    at: string,
    lowered: string[],
    stays: string[],
  ) => {
    if (raw === undefined) return;
    const byRisk = isObject(raw) && !isSpec(raw);
    type Entry = Grade | GradeEffort | (Candidate & Partial<Sized>)[];
    const items: [Risk, Entry, string][] = byRisk
      ? entries(raw).filter(([k]) => (RISKS as readonly string[]).includes(k)).map(([k, v]) => [k as Risk, v as Entry, `${at}.${roleName}.${k}`])
      : RISKS.map((r) => [r, raw as Entry, `${at}.${roleName}`]);
    const repoLayer = layer === 'owner' || layer === 'local' || layer === 'project';
    const critical: string[] = [];
    let elsewhere = false;
    for (const [risk, value, keyPath] of items) {
      const next = resolved(value, layer, false, roleName === 'build');
      const floor = targetFloors[risk];
      const below = !floor || !repoLayer ? [] : isGraded(value)
        ? next.candidates.filter((c) => ranked(c.agent) && rank(c) < rank(floor.c)).map((c) => `${keyPath} is ${label(c, gradeOf(value))}, below ${floor.name} from the ${floor.layer} layer`)
        : value.flatMap((c, i) => (ranked(c.agent) && rank(c) < rank(floor.c) ? [`${keyPath}[${i}] is ${label(c)}, below ${floor.name} from the ${floor.layer} layer`] : []));
      if (below.length) {
        if (byRisk) lowered.push(...below);
        else if (risk === 'critical') critical.push(...below);
        else elsewhere = true;
        continue;
      }
      const kept = layer === 'project' ? (target[risk]?.candidates ?? []).filter((c) => !next.candidates.some((n) => n.agent === c.agent)) : [];
      target[risk] = { ...next, candidates: [...next.candidates, ...kept], ...(byRisk ? { byRisk: true as const } : {}) };
      const first = firstClaude(next.candidates);
      if (first) targetFloors[risk] = { c: first, name: label(first, next.grade), layer };
    }
    // A flat build value only critical work refuses does not set out to lower it, whose shipped build model is above the others':
    // critical keeps the stricter one. One another class refuses too, and a flat verify value, refuse the config.
    if (roleName === 'build' && !elsewhere) stays.push(...critical);
    else lowered.push(...critical);
  };
  for (const { layer, path, at, models: section } of found) {
    const sec = section as Record<string, unknown>;
    const listed = sec['review'];
    if (listed !== undefined) {
      const byRisk = isObject(listed) && !isSpec(listed);
      type Listed = Grade | GradeEffort | (Grade | GradeEffort | Candidate[] | { command: string })[];
      const revItems: [Risk, Listed][] = byRisk
        ? entries(listed).filter(([k]) => (RISKS as readonly string[]).includes(k)).map(([k, v]) => [k as Risk, v as Listed])
        : RISKS.map((r) => [r, listed as Listed]);
      for (const [risk, value] of revItems) {
        const list = reviewLevels[risk];
        if (layer === 'default' || layer === 'user') list.length = 0;
        for (const r of (Array.isArray(value) ? value : [value]).map((e) => {
          const item = reviewer(e, layer);
          return byRisk ? { ...item, byRisk: true as const } : item;
        })) {
          const same = list.find((s) => sameReviewer(s, r, agents, grades));
          if (same === undefined) list.push(r);
          else if (layer !== 'default' && layer !== 'user') same.shadowed = true;
        }
        if (layer === 'default') reviewDefaults[risk] = claudeOf(list).map(({ c }) => c);
      }
    }
    const lowered: string[] = [];
    const stays: string[] = [];
    applyListRole(buildLevels, buildFloors, 'build', sec['build'], layer, at, lowered, stays);
    applyListRole(verifyLevels, verifyFloors, 'verify', sec['verify'], layer, at, lowered, stays);
    keptStricter.push(...stays.map((why) => `${path}: ${why}: critical work keeps the stricter model`));
    for (const role of LIST_ROLES.filter((r) => r !== 'build')) {
      const value = (section as Partial<Record<ListRole, Grade | GradeEffort | Candidate[]>>)[role];
      if (!value) continue;
      const next = resolved(value, layer, false, false);
      const floor = floors[role];
      const repoLayer = layer === 'owner' || layer === 'local' || layer === 'project';
      const below = !floor || !repoLayer ? [] : isGraded(value)
        ? next.candidates.filter((c) => ranked(c.agent) && rank(c) < rank(floor.c)).map((c) => `${at}.${role} is ${label(c, gradeOf(value))}, below ${floor.name} from the ${floor.layer} layer`)
        : value.flatMap((c, i) => (ranked(c.agent) && rank(c) < rank(floor.c) ? [`${at}.${role}[${i}] is ${label(c)}, below ${floor.name} from the ${floor.layer} layer`] : []));
      if (below.length) { lowered.push(...below); continue; }
      // The project config names no other agent itself, so the owner's candidates before it on the agents its value leaves out stay after its own.
      const kept = layer === 'project' ? (models[role]?.candidates ?? []).filter((c) => !next.candidates.some((n) => n.agent === c.agent)) : [];
      models[role] = { ...next, candidates: [...next.candidates, ...kept] };
      const first = firstClaude(next.candidates);
      if (first) floors[role] = { c: first, name: label(first, next.grade), layer };
    }
    if (sec['fableFallback'] !== undefined) {
      const fb = sec['fableFallback'];
      fableFallback = fb === 'wait' ? 'wait' : candidate(fb as Candidate);
      fableFallbackAt = { path, at: `${at}.fableFallback`, layer };
    }
    if (lowered.length) {
      low.push(`${path}: ${lowered.join('; ')}: a repo config cannot lower a role`);
      lowLayers.push(layer);
    }
  }
  // A local section that lowers a role is the user config's error.
  if (low.length) throw new Refused(low.join('\n'), lowLayers.every((l) => l === 'project') ? 'project' : 'user');
  models.build = buildLevels.critical;
  const verifierOf = (risk: Risk): Candidate => {
    const claude = claudeOf(reviewLevels[risk]);
    const pool = claude.some(({ layer }) => layer !== 'project') ? claude.map(({ c }) => c) : [...reviewDefaults[risk], ...claude.map(({ c }) => c)];
    return pool.reduce((a, b) => (rank(b) > rank(a) ? b : a));
  };
  const resolvedVerify = Object.fromEntries(RISKS.map((risk) => [risk, verifyLevels[risk] ?? { candidates: [verifierOf(risk)], layer: 'default' }])) as Record<Risk, Role>;
  if (verifyLevels.critical) models.verify = verifyLevels.critical;
  const verifier = firstClaude(verifyLevels.critical?.candidates ?? []) ?? verifierOf('critical');
  // Validate fableFallback against per-risk levels: it must never name a model listed only in a lower level than a level listing fable.
  if (fableFallback !== 'wait' && fableFallbackAt) {
    const buildMap = Object.fromEntries(RISKS.map((r) => [r, buildLevels[r].candidates])) as Record<Risk, Candidate[]>;
    const verifyMap = Object.fromEntries(RISKS.map((r) => [r, resolvedVerify[r].candidates])) as Record<Risk, Candidate[]>;
    for (const [roleName, map] of [['build', buildMap], ['verify', verifyMap]] as const) {
      for (const risk of RISKS) {
        if (map[risk].some((c) => sameModel(c, FABLE)) && onlyInLowerLevel(map, risk, fableFallback)) {
          throw new Refused(`${fableFallbackAt.path}: ${fableFallbackAt.at}: ${described(fableFallback)} is listed only in a lower risk level than ${roleName}.${risk}; a level never uses a model only a lower level lists`, 'user');
        }
      }
    }
  }
  models.levels = { build: buildLevels, review: reviewLevels, verify: resolvedVerify };
  models.fableFallback = fableFallback;
  // A checked list names a candidate, so an empty one lost them all to served(): its own work holds, as no default model steps in, and
  // a reviewer without one leaves the reviewers, as it would review on the agent's default model. Where only the project config's reviewers
  // are left, none is: a repository adds reviewers to the owner's and never reviews alone.
  const isEmpty = (r: Reviewer) => 'candidates' in r && !r.candidates.length;
  const roles: [string, Reviewer][] = [
    ...(['build', 'review', 'verify'] as const).flatMap((role) => RISKS.flatMap((risk) => [models.levels![role][risk]].flat().map((r): [string, Reviewer] => [`${role}${r.byRisk ? `.${risk}` : ''}`, r]))),
    ...LIST_ROLES.filter((r) => r !== 'build').map((r): [string, Reviewer] => [r, models[r]!]),
  ];
  const emptied = [...new Set(roles.flatMap(([key, r]) => (isEmpty(r) ? [`${files[r.layer]}: models.${key}: ${'sized' in r && r.sized?.length ? HOLDS_UNSIZED : HOLDS}`] : [])))];
  for (const risk of RISKS) {
    const left = reviewLevels[risk].filter((r) => !isEmpty(r));
    reviewLevels[risk] = left.length < reviewLevels[risk].length && left.every((r) => r.layer === 'project') ? [] : left;
  }
  return { settings: { agents, grades, models: { ...models, review: reviewLevels.critical } as RoleSettings['models'], verifier: candidate(verifier) }, errors: keptStricter, emptied };
}

const MONITOR_TITLES: Record<(typeof MONITOR_ROLES)[number], string> = { judge: 'Model that grades jobs', improve: 'Model for Kaizen', analyze: 'Model for weekly analysis', triage: 'Model that sorts issues' };
const AGENT_TITLES: Record<Agent, string> = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity', opencode: 'OpenCode', copilot: 'Copilot CLI' };
const GRADE_TITLES: Record<Grade, string> = { fast: 'Fast grade', standard: 'Standard grade', frontier: 'Frontier grade' };

// shipped: models.json's value of each role. A role a project config takes has its default in cedarloom.schema.json.
export function roleForms(d: RoleSettings, shipped: Record<string, unknown>): Record<string, Schema> {
  const effortName: Schema = { enum: [...EFFORTS] };
  const grade: Schema = { anyOf: [{ enum: [...GRADES] }, { type: 'object', required: ['grade', 'effort'], additionalProperties: false, properties: { grade: { enum: [...GRADES] }, effort: { anyOf: [effortName, { type: 'array', minItems: 2, maxItems: 2, items: effortName }] } } }], description: `a grade (${GRADES.join(', ')}), or { grade, effort } with one effort or a range [low, high] a step starts at the low end of` };
  const candidate = (extra: Record<string, Schema> = {}): Schema => ({ type: 'object', required: ['agent', 'model'], properties: { agent: { enum: [...AGENTS] }, model: { type: 'string' }, effort: { type: 'string' }, ...extra } });
  const candidates = (extra?: Record<string, Schema>): Schema => ({ type: 'array', minItems: 1, items: candidate(extra) });
  const role: Schema = { anyOf: [grade, candidates()] };
  const riskMap = (entry: Schema): Schema => fields(Object.fromEntries(RISKS.map((r) => [r, entry])), `One entry per risk level (${RISKS.join(', ')}).`);
  const buildEntry: Schema = { anyOf: [grade, candidates({ size: { enum: [...BENCH_SIZES] }, bench: { type: 'string' } })] };
  const reviewEntry: Schema = { anyOf: [grade, { type: 'array', minItems: 1, items: { anyOf: [grade, candidates(), fields({ command: pattern(COMMAND, 'A command line that reads the brief on stdin.') }, 'A command reviewer.')] } }] };
  return {
    models: named('Models by role', inCode('modelErrors holds each model and effort to its agent and names the grade, list or class it reads', fields({
      build: named('Models that build', { anyOf: [buildEntry, riskMap(buildEntry)] }),
      review: named('Models that review', { anyOf: [reviewEntry, riskMap(reviewEntry)] }),
      verify: named('Models that verify', { anyOf: [role, riskMap(role)] }),
      fableFallback: named('When Fable is full', { anyOf: [{ const: 'wait' }, candidate()], default: 'wait', description: 'What runs when every account\'s Fable bucket is full: "wait" (default) or a candidate of the same risk level.' }),
      light: named('Model for light tasks', role),
      ...Object.fromEntries(MONITOR_ROLES.map((r) => [r, named(MONITOR_TITLES[r], { ...role, default: shipped[r] })])),
    }, 'The model of each role: a grade, candidates { agent, model, effort }, or a per-risk-level map for build, review and verify; a reviewer may also be a command. The loader checks each model and effort for its agent.'))),
    agents: named('Agents for graded roles', inCode('each agent needs its grades row, and the validators take no contains', { type: 'array', items: { enum: [...AGENTS] }, uniqueItems: true, contains: { const: DEFAULT_AGENT }, default: d.agents, description: 'The agents a graded role runs on, claude among them; each needs a grades row.' })),
    grades: named('Models behind each grade', inCode('as models', fields(Object.fromEntries(AGENTS.map((agent) => [agent, named(`${AGENT_TITLES[agent]} models`, HOSTS[agent].grade === 'openModels'
      ? fields(Object.fromEntries(GRADES.map((g) => [g, named(GRADE_TITLES[g], { type: 'array', minItems: 1, items: { type: 'object', required: ['model'], additionalProperties: false, properties: { model: { type: 'string', pattern: OPEN_MODEL.source } } } })])), 'The open models of each grade, each by its Hugging Face repo id, first one first; each runs on the first model provider that takes it.')
      : HOSTS[agent].grade === 'models'
        ? fields(Object.fromEntries(GRADES.map((g) => [g, named(GRADE_TITLES[g], { type: 'array', minItems: 1, items: { type: 'object', required: ['model'], additionalProperties: false, properties: { model: { type: 'string' } } } })])), 'The antigravity models of each grade, each scored against its own quota group.')
        : fields(Object.fromEntries(GRADES.map((g) => [g, named(GRADE_TITLES[g], { type: 'object', required: ['model'], properties: { model: named('Model name', { type: 'string' }), effort: named('Effort level', { type: 'string' }) } })])), `The ${agent} model and effort of each grade.`))])), 'The model and effort of each grade per agent, over the defaults; Antigravity\'s models and OpenCode\'s open models.'))),
  };
}
