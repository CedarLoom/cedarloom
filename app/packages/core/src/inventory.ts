import { z } from 'zod';
import { ConfigShow } from './agents.ts';
import type { ConfigCompare } from './cedarloom.ts';
import { Capabilities } from './cli-compat.ts';
import { ExtensionId, type ExtensionList } from './extensions.ts';

/** The skills `cedarloom capabilities --json` names active, which the inventory needs. */
export const ActiveSkills = Capabilities.pick({ skills: true });
export type ActiveSkills = z.infer<typeof ActiveSkills>;

/** The rule layers of the rules hook, as `cedarloom config show --json` names them under `instructions`, with why one is not added. */
export const RuleLayers = ConfigShow.pick({ instructions: true });
export type RuleLayers = z.infer<typeof RuleLayers>;

/** Whether an agent's CedarLoom hooks run: `unknown` where config compare could not read it. */
const HookState = z.enum(['on', 'off', 'unknown']);

/**
 * What CedarLoom adds to the agents on this machine: its active skills, each agent's CedarLoom hooks (on, or off or unknown
 * with the fix), the rule layers of its rules hook (with why one is not added), and the approved extensions.
 */
export const Inventory = z.strictObject({
  skills: z.array(z.string()),
  hooks: z.array(z.strictObject({ agent: z.string(), state: HookState, fix: z.string().nullable() })),
  rules: z.array(z.strictObject({ name: z.string(), file: z.string(), error: z.string().nullable() })),
  extensions: z.array(z.strictObject({ id: ExtensionId, version: z.string() })),
});
export type Inventory = z.infer<typeof Inventory>;

type Row = ConfigCompare['rows'][number];

/**
 * An agent's hooks run when its plugin is enabled and its hooks are on: off with the fix of a row that differs, else unknown
 * with the fix of a row config compare could not read.
 */
const hooksOf = (agent: string, rows: Row[]): Inventory['hooks'][number] => {
  const own = rows.filter((row) => row.agent === agent && (row.key === 'enabled' || row.key === 'hooks'));
  const off = own.find(({ state }) => state === 'differs');
  if (off) return { agent, state: 'off', fix: off.fix ?? null };
  const unread = own.find(({ state }) => state === 'missing');
  return unread ? { agent, state: 'unknown', fix: unread.fix ?? null } : { agent, state: 'on', fix: null };
};

/** The inventory of the four reads: each agent config compare reads hooks of, and the approved extensions. */
export const inventoryOf = (
  { skills }: ActiveSkills,
  { rows }: ConfigCompare,
  { instructions }: RuleLayers,
  extensions: ExtensionList,
): Inventory => ({
  skills,
  hooks: rows.filter(({ key }) => key === 'hooks').map(({ agent }) => hooksOf(agent, rows)),
  rules: instructions.map(({ name, file, error }) => ({ name, file, error: error ?? null })),
  extensions: extensions.filter(({ approved }) => approved).map(({ id, version }) => ({ id, version })),
});
