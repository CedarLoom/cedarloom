// The flow templates an extension ships, flows/<name>.flow.json each, and the skills their steps name, skills/<skill>/SKILL.md. One contract for an
// extension that ships with CedarLoom and one from outside: a template names its own extension's skills alone, and both are read only
// from the folder of an extension that may run, checked at each read.
import { lstatSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { builtInFolder, isBuiltIn } from '@cedarloom/contracts/built-in';
import { manifestErrors } from '@cedarloom/contracts/manifest';
import { isObject } from '@cedarloom/contracts/schema';
import { resolveConfig } from '@cedarloom/config/config';
import { extensionOf, type FlowTemplate, isAgentStep, MAX_FLOW_BYTES, stepSkillsOf, validateFlowTemplate } from '@cedarloom/config/flow';
import { REVIEWS } from '@cedarloom/config/model-override';
import { MAX_SKILL_BYTES } from '@cedarloom/shared/skills';
import { escaped } from '@cedarloom/shared/child';
import { shown } from './facts.mts';
import { verifyPluginDir } from './plugins.mts';
import { approvedExtension } from './run.mts';
import { isApproved, own, storeDir } from './store.mts';
import { GitFailed, readRegularJsonFile, recordsIn, type VerifiedExtension } from './verify.mts';

const nameOf = (id: string) => id.slice(id.indexOf('/') + 1);
const flowNames = (manifest: Record<string, unknown>): string[] => {
  const flows = own(manifest, 'flows');
  return Array.isArray(flows) ? flows.filter(isObject).map((flow) => String(own(flow, 'name'))) : [];
};

/** The folder of a skill <extension id>/<skill> in its verified extension, a real folder of the commit with a SKILL.md and no link below it. */
function skillFolder(skill: string, verified: VerifiedExtension): string {
  const folder = verifyPluginDir(extensionOf(skill)!, verified, `skills/${nameOf(skill)}`, 'skill folder');
  // The names as the folder holds them: a file system that ignores letter case would open skill.md too.
  if (!readdirSync(folder).includes('SKILL.md')) throw new Error(`skill ${skill}: its folder holds no SKILL.md`);
  const st = lstatSync(join(folder, 'SKILL.md'));
  if (!st.isFile()) throw new Error(`skill ${skill}: its SKILL.md is no file`);
  if (st.size > MAX_SKILL_BYTES) throw new Error(`skill ${skill}: its SKILL.md is over ${MAX_SKILL_BYTES} bytes`);
  return folder;
}

// The template id of its verified extension, checked with each skill it names. It may only tighten the user config's gates, as a user template.
function templateOf(id: string, verified: VerifiedExtension, env: NodeJS.ProcessEnv): FlowTemplate {
  const baseFloor = resolveConfig({ project: null, skipProject: true, env }).flow;
  const file = `flows/${nameOf(id)}.flow.json`;
  const folder = verifyPluginDir(extensionOf(id)!, verified, 'flows', 'folder');
  const raw = readRegularJsonFile(join(folder, `${nameOf(id)}.flow.json`), file, MAX_FLOW_BYTES);
  if (raw === undefined) throw new Error(`${file}: missing, though the manifest lists the flow`);
  try {
    const template = validateFlowTemplate(raw, { layer: 'extension', baseFloor });
    if (template.id !== id) throw new Error(`its id ${template.id} is not ${id}, the id its extension and file name give`);
    for (const skill of new Set(stepSkillsOf(template.steps))) skillFolder(skill, verified);
    return template;
  } catch (e) {
    if (e instanceof GitFailed) throw e;
    // The message quotes the file's keys and values, which ext add prints before anyone approved it.
    throw new Error(`${file}: ${escaped((e as Error).message)}`);
  }
}

/** Every template a verified extension's manifest lists; a broken one throws. */
export const templatesOf = (verified: VerifiedExtension, env: NodeJS.ProcessEnv): FlowTemplate[] =>
  flowNames(verified.manifest).map((name) => templateOf(`${String(own(verified.manifest, 'id'))}/${name}`, verified, env));

/** The flows of the extensions that may run, by their records alone: approvedTemplate checks the files. */
export function approvedFlows(env: NodeJS.ProcessEnv): { id: string; folder: string; file: string }[] {
  return Object.entries(recordsIn(env)).sort(([a], [b]) => (a < b ? -1 : 1)).flatMap(([id, record]) => {
    const manifest = isObject(record) && isApproved(record) ? own(record, 'manifest') : undefined;
    if (!isObject(manifest) || manifestErrors(manifest).length) return [];
    const folder = join(isBuiltIn(id) ? builtInFolder(id) : join(storeDir(env), id), 'flows');
    return flowNames(manifest).map((name) => ({ id: `${id}/${name}`, folder, file: join(folder, `${name}.flow.json`) }));
  });
}

// The extension and the commit a run is bound to.
const boundTo = (id: string, { commit }: VerifiedExtension) => `${id} ${commit}`;

/** The template id of an extension that may run, with that extension's commit, null where the extension ships none of the name. */
export function approvedTemplate(id: string, env: NodeJS.ProcessEnv): { template: FlowTemplate; commit: string } | null {
  const verified = approvedExtension(extensionOf(id)!, env);
  return flowNames(verified.manifest).includes(nameOf(id)) ? { template: templateOf(id, verified, env), commit: boundTo(extensionOf(id)!, verified) } : null;
}

/** The folder of a skill <extension id>/<skill>, of an extension that may run. */
export const approvedSkillFolder = (skill: string, env: NodeJS.ProcessEnv): string => skillFolder(skill, approvedExtension(extensionOf(skill)!, env));

/** The commits of the extensions that skills belong to, as approvedTemplate gives them, each of which must run: they end a run once one changes. */
export const approvedCommits = (skills: readonly string[], env: NodeJS.ProcessEnv): string[] =>
  [...new Set(skills.flatMap((skill) => extensionOf(skill) ?? []))].sort().map((id) => boundTo(id, approvedExtension(id, env)));

type Step = FlowTemplate['steps'][number];
// The steps of a template, those of parallel branches after theirs, under the branch's name.
const stepsOf = (steps: FlowTemplate['steps'], prefix = ''): { at: string; step: Step }[] =>
  steps.flatMap((step) => [{ at: `${prefix}${step.id}`, step }, ...(step.kind === 'parallel' ? step.branches.flatMap((b) => stepsOf(b.steps, `${prefix}${step.id}/${b.id}/`)) : [])]);

// What a step's workers run on, where the template says so.
function runsOn(step: Step): string | null {
  if (step.kind === 'fanOut') return step.targets.map((t) => [t.agent, t.model, t.effort].filter(Boolean).join(' ')).join(', ');
  if (step.kind !== 'merge' && !isAgentStep(step)) return null;
  return step.model !== undefined ? [step.agent, step.model, step.effort].filter(Boolean).join(' ') : step.modelRole !== undefined ? `the ${step.modelRole} role` : null;
}
// What a registered script writes that its write access, which is of the workspace alone, does not say.
const WRITES: Partial<Record<string, string>> = { triage: ', which sets labels on tickets', 'write-ticket': ', which rewrites the ticket' };

/** What ext approve shows of the flows a verified extension ships: write access, scripts, models, skills with their files, who reviews, and each step as it is written. */
export function flowFacts(verified: VerifiedExtension, env: NodeJS.ProcessEnv): string[] {
  return templatesOf(verified, env).flatMap((template) => {
    const steps = stepsOf(template.steps), skills = [...new Set(stepSkillsOf(template.steps))];
    const named = (tell: (step: Step) => string | null) => steps.flatMap(({ at, step }) => { const told = tell(step); return told === null ? [] : [`step ${shown(at)}${told}`]; }).join('; ');
    const on = (step: Step) => { const model = runsOn(step); return model === null ? '' : ` on ${escaped(model)}`; };
    const reviewing = named((step) => ('role' in step && REVIEWS.has(step.role ?? '') ? `${'skill' in step && step.skill !== undefined ? `, by the extension's skill ${shown(step.skill)}` : ', by its text'}${on(step)}` : null));
    const filesOf = (skill: string) => readdirSync(skillFolder(skill, verified), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => shown(relative(verified.realFolder, join(e.parentPath, e.name)))).sort();
    return [
      `Flow ${shown(template.id)}, ${shown(template.name)}: ${shown(template.description)}`,
      `  reviews: ${template.noReviews ? 'skipped, as the flow runs none at any risk class' : reviewing || 'no step reviews'}`,
      `  writes the workspace: ${named((step) => (step.writeAccess === 'workspace' ? '' : null)) || 'no step'}`,
      `  scripts: ${named((step) => (step.kind === 'script' && step.script !== undefined ? ` runs ${step.script}${WRITES[step.script] ?? ''}` : null)) || 'none'}`,
      `  models: ${named((step) => on(step) || null) || 'as your config sets them'}`,
      ...(skills.length ? skills.map((skill) => `  skill ${shown(skill)}, whose files a worker is told of: ${filesOf(skill).join(', ')}`) : ['  skills: none of its own']),
      ...(template.gates ? [`  gates: ${shown(template.gates)}`] : []),
      ...(template.followUps === undefined ? [] : [`  follow-ups: ${template.followUps}`]),
      `  starts at step ${shown(template.entry)}`,
      ...steps.map(({ at, step }) => {
        // A parallel step's branches show as steps of their own.
        const { id: _, ...rest } = step;
        return `  step ${shown(at)}: ${shown('branches' in rest ? { ...rest, branches: rest.branches.map((b) => b.id) } : rest)}`;
      }),
    ];
  });
}
