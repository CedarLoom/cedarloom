import {
  AGENT_NAMES,
  CAUSES,
  CHOICE,
  CORES,
  FLOWS,
  GIB,
  HOLDS,
  PERCENT,
  PROCESSORS,
  REFUSED,
  RESULTS,
  SCHEMA_VERSION,
  SETTING,
  STEPS,
  SYSTEMS,
  VERSION,
  WEEK,
} from '@cedarloom/monitor/export-fields';
import { z } from 'zod';

const Week = z.string().regex(WEEK);
const Version = z.string().regex(VERSION);
const Count = z.int().nonnegative();
const Result = z.enum(RESULTS);
const Gib = z.enum(GIB.labels);

/**
 * `cedarloom export --json`: how CedarLoom ran on this machine, without a name, path or text of the user's. Strict
 * throughout, and each text from a closed list or a fixed pattern, so a field or value outside them is refused.
 */
export const AnonymousReport = z.strictObject({
  schema_version: z.literal(SCHEMA_VERSION),
  from: Week,
  to: Week,
  versions: z.strictObject({ cedarloom: z.array(Version), node: Version.nullable() }),
  machine: z.strictObject({
    system: z.enum(SYSTEMS),
    processor: z.enum(PROCESSORS),
    cores: z.enum(CORES.labels),
    memory_gib: Gib,
  }),
  agents: z.array(
    z.strictObject({ agent: z.enum(AGENT_NAMES), versions: z.array(Version), sessions: Count, jobs: Count }),
  ),
  steps: z.array(
    z.strictObject({
      week: Week,
      flow: z.enum(FLOWS).nullable(),
      step: z.enum(STEPS),
      runs: Count,
      retries: Count,
      results: z.array(z.strictObject({ result: Result, runs: Count })),
      active_minutes: Count,
      tokens: z.strictObject({ input: Count, output: Count, cache_write: Count, cache_read: Count }),
      tokens_unread: Count,
    }),
  ),
  failures: z.array(z.strictObject({ week: Week, result: Result, cause: z.enum(CAUSES), runs: Count })),
  held_starts: z.array(z.strictObject({ week: Week, reason: z.enum(HOLDS), starts: Count })),
  refused_calls: z.array(z.strictObject({ week: Week, action: z.enum(REFUSED), calls: Count })),
  cleanups: z.array(
    z.strictObject({ week: Week, runs: Count, freed_gib: Gib.nullable(), least_free_gib: Gib.nullable() }),
  ),
  memory: z.strictObject({ cedarloom_gib: Gib.nullable(), machine_percent: z.enum(PERCENT.labels).nullable() }),
  settings: z.array(
    z.strictObject({
      name: z.string().regex(SETTING),
      value: z.union([z.boolean(), z.string().regex(CHOICE)]).nullable(),
    }),
  ),
});
export type AnonymousReport = z.infer<typeof AnonymousReport>;
