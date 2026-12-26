// The rules a push names that the host refused, kept with the rules of the branch its work goes into (branch-rules.mts), so the next
// worker is told before it pushes (branch-check.mts).
import type { NamePattern } from '@cedarloom/contracts/tracker-rules';
import { keptBranchRules, learnPushRules, type PushRules } from './branch-rules.mts';
import { repositoryOf } from './common.mts';

const pattern = (text: string, negate = false): NamePattern => ({ operator: 'regex', pattern: text, negate });
const paths = (over: Partial<NonNullable<PushRules['pathLimits']>>): PushRules => ({ pathLimits: { paths: [], extensions: [], maxPathLength: null, maxFileSize: null, ...over } });
// The words of GitHub, GitLab (ee/lib/ee/gitlab/checks/push_rules) and Gitea and Forgejo (the pre-receive hook). A rule that asks for a
// pull request is left out: it says nothing of what the push holds.
const REFUSALS: [RegExp, (m: RegExpMatchArray) => PushRules][] = [
  [/^- Commits must have verified signatures|^(?:GitLab: )?Commit must be signed|is protected from unverified commit /im, () => ({ signedCommits: true })],
  [/^- This branch must not contain merge commits/im, () => ({ linearHistory: true })],
  [/^- Cannot force-push to this branch/im, () => ({ noForcePush: true })],
  [/not allowed to force push code to a protected branch|is protected from force push/im, () => ({ noForcePush: true })],
  [/^(?:GitLab: )?Commit message does not follow the pattern '(.{1,200})'$/im, (m) => ({ commitPattern: [pattern(m[1]!)] })],
  [/^(?:GitLab: )?Commit message contains the forbidden pattern '(.{1,200})'$/im, (m) => ({ commitPattern: [pattern(m[1]!, true)] })],
  [/^(?:GitLab: )?Branch name '.{1,255}' does not follow the pattern '(.{1,200})'$/im, (m) => ({ branchPattern: [pattern(m[1]!)] })],
  [/is protected from changing file (.{1,200})$/im, (m) => paths({ paths: [m[1]!] })],
  [/exceeds GitHub's file size limit of (\d{1,5})(?:\.\d+)? MB/i, (m) => paths({ maxFileSize: Number(m[1]) * 1024 * 1024 })],
];
// The rules the output of a git push names, by the lines the host sent: none where the host took the push, though it may name the rules
// the login bypassed.
export function refusedPush(output: string): PushRules {
  const plain = output.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
  if (!/^ ! \[remote rejected\] /m.test(plain)) return {};
  const said = plain.split(/[\r\n]+/).flatMap((line) => { const text = /^remote:(.*)$/.exec(line)?.[1]?.replace(/\p{C}/gu, '').trim(); return text ? [text.replace(/^error: /i, '')] : []; }).join('\n');
  return Object.assign({}, ...REFUSALS.flatMap(([re, rules]) => { const m = re.exec(said); return m ? [rules(m)] : []; })) as PushRules;
}
// Keeps the rules that output, of a refused push to branch, names for the work into base, and gives their names. A push to base itself
// tells nothing of a work branch. kept: whether they could be written.
export function learnPush(repo: string, branch: string, base: string, output: string): { named: string[]; kept: boolean } {
  const rules = branch === base ? {} : refusedPush(output), named = Object.keys(rules);
  if (!named.length) return { named, kept: false };
  const provider = repositoryOf(repo), login = provider.login();
  // The rules of base, which hold those learned, are read first where none are kept.
  keptBranchRules(provider, login, repo, base);
  return { named, kept: learnPushRules(provider, login, repo, base, rules) };
}
