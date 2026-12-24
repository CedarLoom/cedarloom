// The flow templates an extension ships, flows/<name>.flow.json each, and the skills their steps name, skills/<skill>/SKILL.md. One contract for an
// extension that ships with CedarLoom and one from outside: a template names its own extension's skills alone, and both are read only
// from the folder of an extension that may run, checked at each read.
import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { builtInFolder, isBuiltIn } from '@cedarloom/contracts/built-in';
import { manifestErrors } from '@cedarloom/contracts/manifest';
import { isObject } from '@cedarloom/contracts/schema';
import { resolveConfig } from '@cedarloom/config/config';
import { extensionOf, type FlowTemplate, MAX_FLOW_BYTES, stepSkillsOf, validateFlowTemplate } from '@cedarloom/config/flow';
import { MAX_SKILL_BYTES } from '@cedarloom/shared/skills';
import { shown } from './facts.mts';
import { verifyPluginDir } from './plugins.mts';
import { approvedExtension } from './run.mts';
import { isApproved, own, storeDir } from './store.mts';
import { readRegularJsonFile, recordsIn, type VerifiedExtension } from './verify.mts';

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
  const { size } = lstatSync(join(folder, 'SKILL.md'));
  if (size > MAX_SKILL_BYTES) throw new Error(`skill ${skill}: its SKILL.md is over ${MAX_SKILL_BYTES} bytes`);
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
    for (const skill of stepSkillsOf(template.steps)) skillFolder(skill, verified);
    return template;
  } catch (e) {
    throw new Error(`${file}: ${(e as Error).message}`);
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

/** The template id of an extension that may run, null where the extension ships none of the name. */
export function approvedTemplate(id: string, env: NodeJS.ProcessEnv): FlowTemplate | null {
  const verified = approvedExtension(extensionOf(id)!, env);
  return flowNames(verified.manifest).includes(nameOf(id)) ? templateOf(id, verified, env) : null;
}

/** The folder of a skill <extension id>/<skill>, of an extension that may run. */
export const approvedSkillFolder = (skill: string, env: NodeJS.ProcessEnv): string => skillFolder(skill, approvedExtension(extensionOf(skill)!, env));

/** The commits of the extensions that names, of templates and skills, belong to, each of which must run: they end a run once one changes. */
export const approvedCommits = (names: readonly string[], env: NodeJS.ProcessEnv): string[] =>
  [...new Set(names.flatMap((name) => extensionOf(name) ?? []))].sort().map((id) => `${id} ${approvedExtension(id, env).commit}`);

// The steps of a template, those of parallel branches after theirs, under the branch's name.
const stepsOf = (steps: FlowTemplate['steps'], prefix = ''): { at: string; step: FlowTemplate['steps'][number] }[] =>
  steps.flatMap((step) => [{ at: `${prefix}${step.id}`, step }, ...(step.kind === 'parallel' ? step.branches.flatMap((b) => stepsOf(b.steps, `${prefix}${step.id}/${b.id}/`)) : [])]);

/** What ext approve shows of the flows a verified extension ships: write access, skills, whether it skips reviews, and each step as it is written. */
export function flowFacts(verified: VerifiedExtension, env: NodeJS.ProcessEnv): string[] {
  return templatesOf(verified, env).flatMap((template) => {
    const steps = stepsOf(template.steps), skills = [...new Set(stepSkillsOf(template.steps))];
    const writing = steps.filter(({ step }) => step.writeAccess === 'workspace').map(({ at }) => shown(at));
    return [
      `Flow ${shown(template.id)}, ${shown(template.name)}: ${shown(template.description)}`,
      `  reviews: ${template.noReviews ? 'skipped, as the flow runs none at any risk class' : 'as its steps give them'}`,
      `  writes the workspace: ${writing.length ? `step ${writing.join(', ')}` : 'no step'}`,
      `  skills: ${skills.length ? skills.map((skill) => `${shown(skill)} from ${shown(`skills/${nameOf(skill)}/SKILL.md`)}`).join(', ') : 'none of its own'}`,
      ...(template.gates ? [`  gates: ${shown(template.gates)}`] : []),
      ...(template.followUps === undefined ? [] : [`  follow-ups: ${template.followUps}`]),
      ...steps.filter(({ step }) => step.kind !== 'end').map(({ at, step }) => {
        // A parallel step's branches show as steps of their own.
        const { id: _, ...rest } = step;
        return `  step ${shown(at)}: ${shown('branches' in rest ? { ...rest, branches: rest.branches.map((b) => b.id) } : rest)}`;
      }),
    ];
  });
}
