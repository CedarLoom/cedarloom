// The code owners of a repository and of the files a pull request changes, and the reviewers it asks for.
import type { RequiredReviewer } from '@cedarloom/contracts/tracker';
import { authorOf, hasLabel, type Pr } from '../records/pull-request.mts';

// A CODEOWNERS line without its comment. A \r, U+2028 or U+2029 within the line ends a comment before it, which then stays: the search
// starts at the last one, so it reads the line once.
function uncommented(line: string): string {
  const from = Math.max(0, ...['\r', '\u2028', '\u2029'].map((end) => line.lastIndexOf(end)));
  const at = line.slice(from).search(/(?:^|\s)#/);
  return (at < 0 ? line : line.slice(0, from + at)).trim();
}

// The CODEOWNERS file's owners: @login entries and @org/team entries; email entries and comments are left out.
export function codeOwners(text: string): { logins: string[]; teams: [string, string][] } {
  const owners = text.split(/\r?\n/).flatMap((line) => uncommented(line).split(/\s+/).slice(1));
  return {
    logins: [...new Set(owners.filter((o) => /^@(?!-)(?!\.)(?!.*\.\.)[A-Za-z0-9._-]+$/.test(o)).map((o) => o.slice(1).toLowerCase()))],
    teams: [...new Set(owners.filter((o) => /^@(?!-)(?!\.)(?!.*\.\.)[A-Za-z0-9._-]+\/[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(o)))].map((o) => o.slice(1).split('/') as [string, string]),
  };
}

// A path glob as a regular expression without anchors: * and ? within a path segment, ** across segments, **/ also across none.
// shortcut: no [] or {}, which CODEOWNERS lacks and rulesets' fnmatch has; add them once a ruleset uses them.
const glob = (p: string) => p.split(/(\*\*\/|\*\*|\*|\?)/)
  .map((s) => (s === '**/' ? '(?:.*/)?' : s === '**' ? '.*' : s === '*' ? '[^/]*' : s === '?' ? '[^/]' : s.replace(/[.+^${}()|[\]\\]/g, '\\$&'))).join('');

// A CODEOWNERS pattern as GitHub reads it: anchored at the root by a leading or inner slash, else at any depth; a trailing slash
// owns a folder's contents; a folder's pattern owns its contents, one ending in * not its subfolders.
function ownerPattern(p: string): RegExp {
  const anchored = p.replace(/\/$/, '').includes('/');
  const body = glob(p.replace(/^\//, '').replace(/\/$/, ''));
  return new RegExp(`^${anchored ? '' : '(?:.*/)?'}${body}${p.endsWith('/') ? '/' : /(^|[^*])\*$/.test(p) ? '$' : '(?:/|$)'}`);
}

// The owners CODEOWNERS gives the changed files: for each file the owners of the last line whose pattern matches it.
export function changedOwners(text: string, files: string[]) {
  const rules = text.split(/\r?\n/).map(uncommented).filter(Boolean).map((line) => ({ line, re: ownerPattern(line.split(/\s+/)[0] ?? '') }));
  return codeOwners(files.map((f) => rules.findLast((r) => r.re.test(f))?.line ?? '').join('\n'));
}

// A required reviewer's pattern matches as fnmatch with FNM_PATHNAME.
export const fnmatch = (p: string) => new RegExp(`^${glob(p.replace(/^\//, ''))}$`);
// The ids of the teams the rules require for files.
export const rulesetTeams = (required: RequiredReviewer[], files: string[]) =>
  [...new Set(required.filter((r) => r.patterns.some((p) => files.some((f) => fnmatch(p).test(f)))).map((r) => r.team))];

// Whether pr waits for a review the watcher asks for: not a draft, and it has the needsHuman label or GitHub blocks it for a missing review.
export const wantsReview = (pr: Pr, needsHuman: string) => !pr.isDraft && (hasLabel(pr, needsHuman) || (pr.mergeStateStatus === 'BLOCKED' && pr.reviewDecision === 'REVIEW_REQUIRED'));

// Whom to ask for pr's review: the code owners of its changed files and the teams its rules require (owners), else fallback() (the
// repository's owner or admins); never its author, nobody already asked or who reviewed. none: nobody but the author qualifies.
export function reviewers(pr: Pr, c: { owners: { logins: string[]; teams: string[] }; fallback: () => string[]; requested: { users: string[]; teams: string[] }; reviewed: string[] }) {
  const author = authorOf(pr);
  const lower = (ls: string[]) => [...new Set(ls.map((l) => l.toLowerCase()))];
  const others = (ls: string[]) => lower(ls).filter((l) => l !== author);
  const teams = lower(c.owners.teams);
  const users = others(c.owners.logins).length || teams.length ? others(c.owners.logins) : others(c.fallback());
  const asked = new Set(lower([...c.requested.users, ...c.reviewed]));
  const askedTeams = new Set(lower(c.requested.teams));
  return { none: !users.length && !teams.length, users: users.filter((l) => !asked.has(l)), teams: teams.filter((t) => !askedTeams.has(t)) };
}
