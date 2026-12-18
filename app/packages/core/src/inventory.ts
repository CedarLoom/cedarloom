import { z } from 'zod';
import { ConfigShow } from './agents.ts';
import type { ConfigCompare } from './cedarloom.ts';
import { Capabilities } from './cli-compat.ts';
import { ExtensionId, type ExtensionList } from './extensions.ts';

/** The skills `cedarloom capabilities --json` names active, which the inventory needs. */
export const ActiveSkills = Capabilities.pick({ skills: true }).required();
export type ActiveSkills = z.infer<typeof ActiveSkills>;

/** The rule layers the rules hook adds, as `cedarloom config show --json` names them under `instructions`. */
export const RuleLayers = ConfigShow.pick({ instructions: true });
export type RuleLayers = z.infer<typeof RuleLayers>;

/**
 * What CedarLoom adds to the agents on this machine: its active skills, each agent's CedarLoom hooks (on, or off with the
 * fix), the rule layers its rules hook adds, and the approved extensions.
 */
export const Inventory = z.strictObject({
  skills: z.array(z.string()),
  hooks: z.array(z.strictObject({ agent: z.string(), on: z.boolean(), fix: z.string().nullable() })),
  rules: z.array(z.strictObject({ name: z.string(), file: z.string() })),
  extensions: z.array(z.strictObject({ id: ExtensionId, version: z.string() })),
});
export type Inventory = z.infer<typeof Inventory>;

/** The inventory of the four reads: a hooks row of config compare is on when its actual value is true. */
export const inventoryOf = (
  { skills }: ActiveSkills,
  { rows }: ConfigCompare,
  { instructions }: RuleLayers,
  extensions: ExtensionList,
): Inventory => ({
  skills,
  hooks: rows
    .filter(({ key }) => key === 'hooks')
    .map(({ agent, actual, fix }) => ({ agent, on: actual === true, fix: fix ?? null })),
  rules: instructions.map(({ name, file }) => ({ name, file })),
  extensions: extensions.filter(({ approved }) => approved).map(({ id, version }) => ({ id, version })),
});
