import { z } from 'zod';
import { JsonValue } from './canonical-json.ts';
import { Finding } from './finding.ts';

// The JSON of the cedarloom command as its README documents it; z.object drops keys a newer command adds.

/** `cedarloom config compare`: each host's config against CedarLoom's suggestions, with the fix of each row that differs. */
export const ConfigCompare = z.object({
  rows: z.array(
    z.object({
      host: z.string(),
      key: z.string(),
      suggested: JsonValue.optional(),
      actual: JsonValue.optional(),
      state: z.enum(['match', 'differs', 'missing']),
      fix: z.string().optional(),
    }),
  ),
});
export type ConfigCompare = z.infer<typeof ConfigCompare>;

/** `cedarloom todo --json`: the steps only the owner can take, each with its command (an argv) or its page. */
export const OwnerSteps = z.object({
  steps: z.array(
    z.union([
      z.object({ kind: z.string(), target: z.string(), reason: z.string(), command: z.array(z.string()).min(1) }),
      z.object({ kind: z.string(), target: z.string(), reason: z.string(), page: z.url({ protocol: /^https?$/ }) }),
    ]),
  ),
});
export type OwnerSteps = z.infer<typeof OwnerSteps>;
/** The steps, and a warning when todo could not read every repository or check. */
export const OwnerStepsResult = OwnerSteps.extend({ findings: z.array(Finding) });

/** A GitHub user or organization; never starting with "-", so no command takes it for a flag. */
export const Owner = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/);
/** A GitHub repository as owner/repo, its owner an Owner. */
export const RepoName = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/);

/** The watcher's status, its last log lines and `cedarloom list` as the command prints them. */
export const WatcherShortcuts = z.strictObject({ status: z.string(), logs: z.string(), list: z.string() });
export type WatcherShortcuts = z.infer<typeof WatcherShortcuts>;

/** The open pull requests labeled needs-owner. */
export const NeedsOwner = z.strictObject({
  pullRequests: z.array(
    z.strictObject({
      repo: RepoName,
      number: z.number().int(),
      title: z.string(),
      url: z.url({ protocol: /^https$/ }),
    }),
  ),
});
export type NeedsOwner = z.infer<typeof NeedsOwner>;

/** The repositories the machine config names, which `cedarloom pause` and `resume` act on. */
export const WatchedRepos = z.strictObject({ repos: z.array(RepoName) });
export type WatchedRepos = z.infer<typeof WatchedRepos>;

/** What a watcher command printed. */
export const CommandOutput = z.strictObject({ output: z.string() });
export type CommandOutput = z.infer<typeof CommandOutput>;
