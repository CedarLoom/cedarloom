import { z } from 'zod';
import { ReportData, TaskRecords } from './measures.ts';

// What `cedarloom` records of a run beside what the app's views read: the inventory of what was active, the flow, step and
// cause of each job, and where the tokens went (docs/monitor.md). Names, versions, hashes and counts only.

const InventoryHash = z.string().regex(/^[0-9a-f]{12}$/);
const Version = z.string().nullable();
// The plugin that brings an item, null for one of its own.
const Plugin = z.string().nullable();

/** `cedarloom inventory --json`: the plugins, skills, agents, hooks and MCP servers that were active, by their hash. */
export const Inventory = z.object({
  hash: InventoryHash,
  schema_version: z.literal(1),
  host: z.object({
    agent: z.string(),
    version: Version,
    model: z.string().nullable(),
    effort: z.string().nullable(),
    account: z.string().nullable(),
  }),
  plugins: z.array(
    z.object({
      name: z.string(),
      version: Version,
      marketplace: z.string().nullable(),
      scope: z.string(),
      enabled: z.boolean(),
    }),
  ),
  skills: z.array(z.object({ name: z.string(), source: z.string(), plugin: Plugin, version: Version })),
  agents: z.array(z.object({ name: z.string(), source: z.string(), plugin: Plugin })),
  hooks: z.array(z.object({ event: z.string(), source: z.string(), plugin: Plugin, count: z.int() })),
  mcp_servers: z.array(
    z.object({ name: z.string(), scope: z.string(), transport: z.string().nullable(), plugin: Plugin }),
  ),
  // The places of the config files that could not be read.
  unread: z.array(z.string()),
});

const InventoryItem = z.object({ kind: z.string(), name: z.string(), from: z.string() });
const InventoryValue = z.union([z.string(), z.int(), z.boolean()]).nullable();

/** `cedarloom inventory diff --json`: what inventory b adds to a, lacks of it and holds otherwise. */
export const InventoryDiff = z.object({
  schema_version: z.literal(1),
  a: InventoryHash,
  b: InventoryHash,
  added: z.array(InventoryItem),
  removed: z.array(InventoryItem),
  changed: z.array(InventoryItem.extend({ field: z.string(), before: InventoryValue, after: InventoryValue })),
});

/** `cedarloom report --json` with the inventory of each counted session that recorded one. */
export const ReportWithInventories = ReportData.extend({
  scan: ReportData.shape.scan.extend({
    inventories: z.array(z.object({ session: z.string(), inventory: InventoryHash })),
  }),
});

const TaskJob = TaskRecords.element.shape.jobs.element;

/**
 * `cedarloom tasks --json` with each task's flow and risk class, and each job's inventory, flow, step, causes (what made it
 * start), the step that caused it and its review verdicts; each token row has the step and role that spent it.
 */
export const AttributedTasks = z.array(
  TaskRecords.element.extend({
    flow: z.string().nullable(),
    risk: z.string().nullable(),
    jobs: z.array(
      TaskJob.extend({
        tokens: z
          .array(TaskJob.shape.tokens.unwrap().element.extend({ step: z.string(), role: z.string() }))
          .nullable(),
        inventory: InventoryHash.nullable(),
        flow: z.string().nullable(),
        step: z.string(),
        risk: z.string().nullable(),
        causes: z.array(z.object({ kind: z.string(), names: z.array(z.string()) })),
        causedBy: z.string().nullable(),
        reviews: z.array(z.object({ reviewer: z.string(), raised: z.int().nullable(), taken: z.int() })),
      }),
    ),
  }),
);

const Figure = z.object({ mean: z.number(), median: z.number(), share: z.number().nullable() });
// fresh: input, output and cache writes; all: with the cache reads.
const USE = { count: z.int(), fresh: Figure, all: Figure };

/** `cedarloom tasks --breakdown --json`: the tokens per flow, step and reviewer, the rework, and what followed the merges. */
export const TaskBreakdown = z.object({
  tasks: z.int(),
  unread: z.int(),
  flows: z.array(z.object({ flow: z.string().nullable(), ...USE })),
  steps: z.array(z.object({ flow: z.string().nullable(), step: z.string(), ...USE })),
  rework: z.array(
    z.object({ flow: z.string().nullable(), by: z.string().nullable(), jobs: z.int(), fresh: z.int(), all: z.int() }),
  ),
  reviewers: z.array(
    z.object({
      reviewer: z.string(),
      use: z.object(USE).nullable(),
      raised: z.int(),
      taken: z.int(),
      rejected: z.int(),
      takeRate: z.number().nullable(),
      takenPer100k: z.number().nullable(),
    }),
  ),
  merged: z.array(
    z.object({
      flow: z.string().nullable(),
      model: z.string().nullable(),
      risk: z.string().nullable(),
      tasks: z.int(),
      reverted: z.int(),
      fixedAfter: z.int(),
      hours: z.number(),
      retries: z.int(),
      questions: z.int(),
    }),
  ),
});
