// Which plugin and MCP server a row of the usage scan belongs to, and the scan's tokens, time and cost summed per name (--by).
import type { Agent } from '@cedarloom/hosts/registry';
import type { Price } from '../cost.mts';
import type { Inventory } from '../inventory.mts';
import { addSpent, type Cell, type Kind, name, type Spent, sumOf, type Usage, zero } from './usage.mts';

export const GROUPS = ['plugin', 'skill', 'subagent', 'mcp', 'model', 'account', 'inventory'] as const;
export type By = (typeof GROUPS)[number];
// name null: the tokens that no item of the kind took. wall_ms null: transcripts name no time per model or account. cost_usd: of the
// tokens with a price, null where none has one; unpriced_tokens: the others.
export type Group = { name: string | null; wall_ms: number | null; cost_usd: number | null; estimated: boolean; unpriced_tokens: number } & Spent;

type Setup = Pick<Inventory, 'plugins' | 'skills' | 'agents' | 'mcp_servers'>;
// The MCP server of a tool: Claude Code, Codex and Antigravity name it mcp__<server>__<tool>, OpenCode <server>_<tool>, which only the
// session's inventory (setup) tells from another tool.
export function serverOf(agent: Agent, tool: string, setup: Setup | undefined): string | null {
  if (tool.startsWith('mcp__')) return tool.split('__')[1] || null;
  if (agent !== 'opencode') return null;
  const server = setup?.mcp_servers.map((s) => s.name).filter((n) => tool.startsWith(`${n.replace(/[^\w-]/g, '_')}_`)).sort((a, b) => b.length - a.length)[0];
  return server === undefined ? null : name(server);
}

// The plugin of an item, null for one of no plugin or an unknown one. A skill or agent of a plugin is named <plugin>:<name>, and Claude
// Code names a plugin's MCP server plugin_<plugin>_<server>, where the inventory tells which underscore ends the plugin; any other name takes its plugin from the inventory, where every item of
// that name is the plugin's.
export function pluginOf(agent: Agent, kind: Kind, item: string, setup: Setup | undefined): string | null {
  const only = (items: { name: string; plugin: string | null }[], own: string) => {
    const plugins = new Set(items.filter((i) => name(i.name) === own).map((i) => i.plugin));
    const [plugin] = plugins;
    return plugins.size === 1 && plugin ? name(plugin) : null;
  };
  if (kind === 'tool') {
    const server = serverOf(agent, item, setup);
    if (server === null) return null;
    const plugin = !setup ? /^plugin_([^_]+)_[^_]+$/.exec(server)?.[1] : setup.plugins.map((p) => p.name).filter((n) => server.startsWith(`plugin_${n.replace(/[^\w-]/g, '_')}_`)).sort((a, b) => b.length - a.length)[0];
    return plugin === undefined ? only(setup?.mcp_servers ?? [], server) : name(plugin);
  }
  if (kind === 'reference') return null;
  const [prefix, rest] = item.split(':');
  if (rest !== undefined) return setup && !setup.plugins.some((p) => p.name === prefix) ? null : prefix!;
  return only((kind === 'skill' ? setup?.skills : setup?.agents) ?? [], item);
}

// The groups of the cells by by, the most tokens first. Each cell is in one group, so the groups' tokens sum to the sessions' totals. A
// plugin takes the tokens of its MCP tools, else of its active skill, else of its subagent. The time is that of the usage rows of the
// group's items, which overlaps where an item runs inside another of its plugin.
export function groupsOf(by: By, cells: Cell[], usage: Usage[], { setupOf, inventoryOf, price }: { setupOf: (session: string) => Setup | undefined; inventoryOf: (session: string) => string | null; price: (row: { agent: Agent; session: string }, model: string) => Price | null }): Group[] {
  const plugin = (at: { agent: Agent; session: string }, kind: Kind, name: string | null) => (name === null ? null : pluginOf(at.agent, kind, name, setupOf(at.session)));
  const cellName: Record<By, (c: Cell) => string | null> = {
    plugin: (c) => plugin(c, 'tool', c.tool) ?? plugin(c, 'skill', c.skill) ?? plugin(c, 'subagent', c.subagent),
    skill: (c) => c.skill, subagent: (c) => c.subagent, mcp: (c) => (c.tool === null ? null : serverOf(c.agent, c.tool, setupOf(c.session))),
    model: (c) => c.model, account: (c) => c.account, inventory: (c) => inventoryOf(c.session),
  };
  const rowName: Partial<Record<By, (r: Usage) => string | null>> = {
    plugin: (r) => plugin(r, r.kind, r.name), skill: (r) => (r.kind === 'skill' ? r.name : null), subagent: (r) => (r.kind === 'subagent' ? r.name : null),
    mcp: (r) => (r.kind === 'tool' ? serverOf(r.agent, r.name, setupOf(r.session)) : null), inventory: (r) => (r.kind === 'tool' ? inventoryOf(r.session) : null),
  };
  const timed = rowName[by];
  const groups = new Map<string | null, Group>();
  const groupOf = (name: string | null) => groups.get(name) ?? groups.set(name, { name, wall_ms: timed && name !== null ? 0 : null, cost_usd: null, estimated: false, unpriced_tokens: 0, ...zero() }).get(name)!;
  for (const cell of cells) {
    const group = groupOf(cellName[by](cell));
    addSpent(group, cell);
    if (cell.usd !== undefined) {
      group.cost_usd = (group.cost_usd ?? 0) + cell.usd;
      continue;
    }
    // A transcript names no item of a turn's tokens, so their split over a group's items is an estimate.
    group.estimated ||= timed !== undefined && by !== 'inventory';
    const found = price(cell, cell.model);
    if (!found) group.unpriced_tokens += sumOf(cell);
    else {
      group.cost_usd = (group.cost_usd ?? 0) + found.rate * sumOf(cell);
      group.estimated ||= !found.own;
    }
  }
  for (const row of timed ? usage : []) {
    const name = timed!(row);
    if (name !== null) groupOf(name).wall_ms! += row.wall_ms;
  }
  return [...groups.values()].sort((a, b) => sumOf(b) - sumOf(a) || String(a.name).localeCompare(String(b.name)));
}
