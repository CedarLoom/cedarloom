// Usage: node security.mjs <owner/repo>: reads the repository's visibility and its open Dependabot, code scanning and secret scanning alerts with gh and prints one JSON line { repo, alerts, unread }: each alert { key, kind, number, url, action }, key "<owner/repo in lower case> <kind>-<number>-<action>", action fix with { ecosystem, package, manifest, version } for a Dependabot alert with a patched version in a PRIVATE repository, else report; unread names each kind gh could not read, with its error line (a feature that is off, no access). A failed visibility read or any other error prints one line and exits 2.
import { parseArgs } from 'node:util';
import { REPO } from './approval.mjs';
import { escaped, isMain, json, sh } from './policy.mjs';

const KINDS = { dependabot: 'dependabot/alerts', 'code-scanning': 'code-scanning/alerts', 'secret-scanning': 'secret-scanning/alerts' };

// What each open alert gets: a fix pull request for a dependency update GitHub names in a PRIVATE repository, a report for everything else (a code change, a secret only its owner can rotate, or any alert where an issue would show the weakness to others).
export function triage(repo, read, visibility) {
  return Object.entries(read).flatMap(([kind, list]) => list.map((alert) => {
    const version = kind === 'dependabot' && visibility === 'PRIVATE' ? alert.security_vulnerability?.first_patched_version?.identifier : null;
    const base = { kind, number: alert.number, url: alert.html_url };
    // The key holds the repository, as one state folder serves several, and the action, so an alert reported first is filed again once it gets a fix.
    const key = (action) => `${repo.toLowerCase()} ${kind}-${alert.number}-${action}`;
    return version
      ? { key: key('fix'), ...base, action: 'fix', fix: { ecosystem: alert.dependency.package.ecosystem, package: alert.dependency.package.name, manifest: alert.dependency.manifest_path, version } }
      : { key: key('report'), ...base, action: 'report' };
  }));
}

if (isMain(import.meta.url)) {
  try {
    const { positionals } = parseArgs({ args: process.argv.slice(2), allowPositionals: true, strict: true });
    const [repo, ...rest] = positionals;
    if (!REPO.test(repo ?? '') || rest.length) throw new Error('usage: node security.mjs <owner/repo>');
    const { visibility } = JSON.parse(sh(process.cwd(), 'gh', ['repo', 'view', repo, '--json', 'visibility']));
    const read = {}, unread = [];
    for (const [kind, path] of Object.entries(KINDS)) {
      try {
        read[kind] = JSON.parse(sh(process.cwd(), 'gh', ['api', '--paginate', '--slurp', `repos/${repo}/${path}?state=open&per_page=100`])).flat();
      } catch (e) {
        unread.push({ kind, error: escaped(String(e.stderr || e.message).trim().split('\n')[0]) });
      }
    }
    console.log(json({ repo, alerts: triage(repo, read, visibility), unread }));
  } catch (e) {
    console.error(escaped(e.message));
    process.exitCode = 2;
  }
}
