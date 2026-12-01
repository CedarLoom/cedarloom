// Usage: node approve.mjs <owner/repo> <number> <base> <head> <clone> <findings file> [--part], or with --earlier in place of the findings file. The reviewer bot's review on GitHub of the range <base>..<head> it reviewed in <clone>, its own scratch clone (bot-reviewer.md, step 6): one review pinned to <head> by commit_id, under the bot's own gh login, whose body lists the findings still open. merge.mjs merges only a reviewed head whose latest review by the policy's review.reviewer login is an approval, and a review of the whole range records a reviewed head that a later re-review may take as its base. gh and git run as child processes, as for delete-branch.mjs.
// It posts only when <base> is an ancestor of <head> and either the merge base of <head> with the default branch in <clone> (a first review) or the commit of an earlier review of the whole range by this gh login on the pull request (a re-review): the range comes from the project bot's prompt, so a base nobody reviewed would approve code nobody read.
// The earlier findings are those that this login's reviews of <base> list, never the prompt's: --earlier prints them, one per line, and posts nothing. The findings file is JSON, { "findings": [{ "severity": "Blocking" | "Important", "file", "line", "summary" }], "fixed": [<earlier finding line>] }: the run's own Blocking and Important findings, and each earlier finding it found fixed, as --earlier printed it. The review approves only when no finding is open, its own or an earlier one, and --part (a run over a part of the range) never approves.
// Prints the review's URL and exits 0; exit 1 when it refused the base or gh or git failed, 2 for a bad argument or findings file.
import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { gitProgram } from '../../hooks/git-program.mjs';
import { REPO } from './approval.mjs';
import { escaped, isMain, sh } from './policy.mjs';

const COMMIT = /^[0-9a-f]{40}$/;
const PART = 'CedarLoom review: part at ';
const SEVERITIES = new Set(['Blocking', 'Important']);
const oneLine = (s) => typeof s === 'string' && s.trim() !== '' && !/[\r\n]/.test(s);

// The findings file's content as { findings, fixed }, each finding as its line; throws on any other shape.
export function findingsOf(text) {
  const { findings, fixed } = JSON.parse(text);
  if (!Array.isArray(findings) || !Array.isArray(fixed) || !fixed.every(oneLine)) throw new Error('the findings file needs the arrays findings and fixed, fixed of single lines');
  return {
    findings: findings.map((f) => {
      if (!SEVERITIES.has(f?.severity) || !oneLine(f.file) || !Number.isInteger(f.line) || f.line < 1 || !oneLine(f.summary)) throw new Error('each finding needs severity Blocking or Important, a file, a line number and a one-line summary');
      return `${f.severity} ${f.file}:${f.line} ${f.summary}`;
    }),
    fixed,
  };
}

// { earlier } when <base>..<head> may be posted as reviewed, with the findings this login's reviews of <base> list, else { refused } with the reason. gh(...args) and git(...args) give stdout or throw, git with the exit code as status.
export function earlier({ gh, git, repo, n, base, head }) {
  try {
    git('merge-base', '--is-ancestor', base, head);
  } catch (e) {
    if (e.status === 1) return { refused: `the base ${base} is not an ancestor of the head ${head}` };
    throw e;
  }
  const branch = JSON.parse(gh('repo', 'view', repo, '--json', 'defaultBranchRef')).defaultBranchRef.name;
  if (git('merge-base', `refs/remotes/origin/${branch}`, head).trim() === base) return { earlier: [] };
  // The login gh posts under, not an argument: only this login's own earlier review vouches for the base and its findings.
  const login = gh('api', 'user', '--jq', '.login').trim();
  const own = gh('api', `repos/${repo}/pulls/${n}/reviews?per_page=100`, '--paginate', '--jq', '.[] | {login: .user.login, commit: .commit_id, body}')
    .split('\n').filter(Boolean).map((line) => JSON.parse(line))
    .filter((r) => r.login === login && r.commit === base);
  // A part read only some of the range, so it vouches for no base; its findings count all the same.
  if (!own.some((r) => !r.body.startsWith(PART))) return { refused: `the base ${base} is neither the merge base with ${branch} nor a head that a review of the whole range by ${login} names` };
  return { earlier: [...new Set(own.flatMap((r) => r.body.split('\n').filter((l) => l.startsWith('- ')).map((l) => l.slice(2))))] };
}

// Posts the review and returns { url }, or { refused } and posts nothing. findings and fixed as findingsOf gives them.
export function post({ gh, git, repo, n, base, head, findings, fixed, part }) {
  const reviewed = earlier({ gh, git, repo, n, base, head });
  if (reviewed.refused) return reviewed;
  const open = [...new Set([...reviewed.earlier.filter((f) => !fixed.includes(f)), ...findings])];
  const [event, title] = part ? ['COMMENT', PART] : open.length ? ['COMMENT', 'CedarLoom review: findings at '] : ['APPROVE', 'CedarLoom review: approved at '];
  const body = [`${title}${head}`, ...(open.length ? ['', ...open.map((f) => `- ${f}`)] : [])].join('\n');
  // commit_id pins the review to the reviewed commit: without it GitHub takes the head at the time of the post, which a push may have moved (https://docs.github.com/en/rest/pulls/reviews#create-a-review-for-a-pull-request).
  return { url: gh('api', '--method', 'POST', `repos/${repo}/pulls/${n}/reviews`, '-f', `commit_id=${head}`, '-f', `event=${event}`, '-f', `body=${body}`, '--jq', '.html_url').trim() };
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2);
  const part = args.at(-1) === '--part';
  const [repo, n, base, head, clone, file, ...rest] = part ? args.slice(0, -1) : args;
  const usage = (why) => {
    console.error(escaped(why ?? 'usage: node approve.mjs <owner/repo> <number> <base> <head> <clone> <findings file> [--part], or --earlier in place of the findings file; base and head full commit SHAs, the clone and the findings file absolute paths'));
    process.exit(2);
  };
  const reading = file === '--earlier';
  if (rest.length || (reading && part) || !REPO.test(repo ?? '') || !/^[1-9]\d*$/.test(n ?? '') || !COMMIT.test(base ?? '') || !COMMIT.test(head ?? '') || !isAbsolute(clone ?? '') || !(reading || isAbsolute(file ?? ''))) usage();
  let found;
  if (!reading) {
    try {
      found = findingsOf(readFileSync(file, 'utf8'));
    } catch (e) {
      usage(`the findings file: ${e.message.split('\n')[0]}`);
    }
  }
  try {
    const program = gitProgram();
    if (!program) throw new Error('git is in no absolute folder of PATH');
    const git = (...a) => sh(clone, program, ['--no-replace-objects', '-C', clone, ...a]);
    const gh = (...a) => sh(process.cwd(), 'gh', a);
    const result = reading ? earlier({ gh, git, repo, n, base, head }) : post({ gh, git, repo, n, base, head, ...found, part });
    if (result.refused) {
      console.error(escaped(result.refused));
      process.exit(1);
    }
    console.log(reading ? result.earlier.join('\n') : result.url);
  } catch (e) {
    console.error(escaped((e.stderr?.toString().trim() || e.message).split('\n')[0]));
    process.exit(1);
  }
}
