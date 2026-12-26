import { z } from 'zod';
import { JsonValue } from '../canonical-json.ts';

// A rule of a branch, beside what the setting branchRules turns off or adds to it.
const BranchRule = z.object({
  name: z.enum([
    'signedCommits',
    'linearHistory',
    'mergeMethods',
    'requiredChecks',
    'upToDate',
    'approvals',
    'codeOwners',
    'lastPushApproval',
    'resolvedThreads',
    'requiredReviewers',
    'commitPattern',
    'branchPattern',
    'pathLimits',
  ]),
  // How the provider reads the host's rule: native; emulated, in part; unbuilt, not yet; host, the host has no such rule.
  support: z.enum(['native', 'emulated', 'unbuilt', 'host']),
  host: JsonValue,
  // The host's rule counts for nothing here.
  off: z.boolean(),
  added: JsonValue,
  // What a refused merge named.
  learned: JsonValue,
  inForce: JsonValue,
  // null: the host's rule is not read, or may be in a source that is not.
  differs: z.boolean().nullable(),
  notes: z.array(z.string()),
});

/** `cedarloom project <owner/repo> --branch-rules --json`: the host's rules of the default branch beside CedarLoom's own, a row for each rule. */
export const ProjectBranchRules = z.object({
  repo: z.string(),
  settings: z.object({}),
  branchRules: z.object({
    branch: z.string(),
    // The host's page of its rules.
    page: z.url({ protocol: /^https?$/ }).nullable(),
    rules: z.array(BranchRule),
    // What this login may not read of the host's rules.
    unread: z.array(z.string()),
    // The host's rule types CedarLoom does not know.
    other: z.array(z.string()),
    queue: z.object({ kind: z.string() }).nullable(),
    // The host's rules that differ from the read before; null without one.
    changed: z.array(z.string()).nullable(),
  }),
});

export const readers = [ProjectBranchRules];
