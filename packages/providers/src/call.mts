#!/usr/bin/env node
// The cedarloom command's host calls: one repository or issue provider operation per call, JSON in and out, so the command reaches
// any provider without importing plugin code. Each call runs on the providers its repository's config names, the user config's for a
// call without one. Only the operations the command makes run (OPERATIONS); the guard refuses the writes to a session, and imports
// this file for them, so it loads the providers only when it runs. The text of a new issue or a comment is checked as issue edit checks a body.
// Usage: node call.mts <repository|issues> <operation> < calls.json
// calls.json: a list of calls, each { "repo": "<repository>" | null, "args": [<the operation's arguments>] }.
// Exit 0 with a JSON list on stdout, one answer per call in order: { "value": <its result> } or { "error": "<its first error line>" };
// 2 usage error.
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { help } from '@cedarloom/shared/help';
import type { Hosted } from '@cedarloom/contracts/names';

// The operations of each capability the command makes, the reads and the writes apart.
export const OPERATIONS = {
  repository: {
    reads: ['login', 'tokenRights', 'viewerPermission', 'ownerRepositories', 'openPullRequests', 'defaultBranch', 'pullRequest', 'pullRequests', 'commitChecks', 'pullRequestFiles', 'runHeadRepository', 'closingIssues', 'projectFacts', 'alerts'],
    writes: ['mergePullRequest', 'disableAutoMerge', 'commentPullRequest', 'applyRuleChange'],
  },
  issues: {
    reads: ['view', 'read', 'list', 'comments', 'labelNames', 'blocking', 'questionRead', 'login', 'tokenRights'],
    writes: ['addLabel', 'removeLabel', 'create', 'comment'],
  },
} as const satisfies Record<Hosted, { reads: readonly string[]; writes: readonly string[] }>;

type Call = { repo: string | null; args: unknown[] };
const isCall = (c: unknown): c is Call => typeof c === 'object' && c !== null && 'repo' in c && (c.repo === null || typeof c.repo === 'string') && 'args' in c && Array.isArray(c.args);

// The answers to calls of operation, in order; a call that fails answers its error and the others still run.
async function answer(capability: Hosted, operation: string, calls: Call[]): Promise<({ value: unknown } | { error: string })[]> {
  const [{ resolveConfig }, { hosted, runner }] = await Promise.all([import('@cedarloom/config/config'), import('./registry.mts')]);
  const check = capability === 'issues' && (operation === 'create' || operation === 'comment') ? (await import('./tracker/issue.mts')).checkSentText : undefined;
  // Which of the rights CedarLoom needs the token lacks. No operation of a provider: null for one whose host names no token's rights.
  const rights = operation === 'tokenRights' ? (await import('@cedarloom/tracker-gitea/rights')).tokenRights : undefined;
  const names = new Map<string, Record<Hosted, string>>();
  const run = runner();
  return calls.map(({ repo, args }) => {
    try {
      const key = (repo ?? '').toLowerCase();
      let picked = names.get(key);
      if (!picked) {
        // A key of providers.issueMap (ENG, PROJ, a tracker path) goes to the issue provider the map gives it.
        const cfg = repo && !repo.includes('/') ? resolveConfig({ project: null }) : resolveConfig({ project: null, ...(repo ? { repo } : {}) });
        const tracker = repo ? Object.entries(cfg.issueMap).find(([k]) => k.toLowerCase() === key)?.[1] : undefined;
        names.set(key, picked = tracker ? { ...cfg.providers, issues: tracker.issues } : cfg.providers);
      }
      if (rights) { const name = picked[capability]; return { value: name === 'gitea' || name === 'forgejo' ? rights(name, capability, repo) : null }; }
      const provider = hosted(picked, run)[capability] as unknown as Record<string, (...a: unknown[]) => unknown>;
      if (operation === 'create') check?.(picked.issues, String(args[0]), null, String(args[3]), 'cedarloom issue new');
      else check?.(picked.issues, String(args[0]), Number(args[1]), String(args[2]), 'cedarloom answer');
      // undefined, which JSON cannot carry, as null.
      return { value: provider[operation]!(...args) ?? null };
    } catch (e) {
      return { error: String((e as { stderr?: unknown }).stderr || (e as Error).message).trim().split('\n')[0] ?? '' };
    }
  });
}

async function main(argv: string[]) {
  const [capability, operation, ...rest] = argv;
  const known = capability === 'repository' || capability === 'issues' ? OPERATIONS[capability] : undefined;
  if (!known || rest.length || !([...known.reads, ...known.writes] as string[]).includes(operation ?? '')) {
    console.error('usage: node call.mts <repository|issues> <operation> < calls.json');
    return 2;
  }
  let calls: unknown;
  try { calls = JSON.parse(readFileSync(0, 'utf8')); } catch { /* refused below */ }
  if (!Array.isArray(calls) || !calls.every(isCall)) {
    console.error('call.mts: stdin is not a JSON list of calls, each { "repo": <repository or null>, "args": [...] }');
    return 2;
  }
  process.stdout.write(`${JSON.stringify(await answer(capability as Hosted, operation!, calls))}\n`);
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)) && !help(import.meta.url, process.argv.slice(2))) process.exitCode = await main(process.argv.slice(2));
