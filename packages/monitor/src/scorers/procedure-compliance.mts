// The procedure-compliance scorer, a script scorer: checks the workflow steps a run's transcript shows, with no model call. A run with
// no edit is compliant. Otherwise it needs a risk class (a flow run's brief names it, a follow-up or conflict repair counts as high,
// any other run needs a `Risk:` line before the first edit) and a test or check run after the last edit before a push, else skipped-rules. A local end-to-end run, or no review (a review
// agent, skill or script) of high or critical work in a flow with a review step, which a separate review job of the watcher may have done,
// is a minor-gap. The script
// e2e:failed, which runs the failed browser tests of a red CI, is no local end-to-end run.
import { editsOf, events } from './transcript.mts';
import { TESTS } from './tests-run.mts';

export const name = 'procedure-compliance';
export const version = 5;
export const description = 'Whether the run followed the workflow steps its instructions name.';
export const passingScore = 0.5;
export const samplingRate = 100;
export const labels = [{ value: 'compliant', score: 1 }, { value: 'minor-gap', score: 0.5 }, { value: 'skipped-rules', score: 0 }];
const RISK = /^\s*Risk:\s*(low|medium|high|critical)\b/im;
const PUSH = /(?:^|[;&|(\n]\s*)git\s+(?:-\S+\s+)*push\b/;
// A command that starts end-to-end tests, at the start of a shell command as TESTS reads it: a package script named for them, or Playwright's or Cypress's own runner.
const MANAGER = String.raw`(?:npx|bunx|npm|pnpm|yarn|bun)\s+(?:(?:run|exec|dlx|-[^\s;&|]*(?:\s+(?!(?:run|exec|dlx)\s)[^\s;&|-][^\s;&|]*)?)\s+)*`;
const E2E = new RegExp(String.raw`(?:^|[;&|(\n]\s*|\s--\s+)(?:\w+=\S*\s+)*(?:${MANAGER}(?:[\w.-]+:)*e2e(?!:failed(?![\w.:-]))(?::[\w.:-]+)?|(?:${MANAGER})?(?:[^\s;&|]*/)?(?:playwright\s+test|cypress\s+(?:run|open)))(?=[\s;&|)]|$)`);
const REVIEW = /\breview(?:\.mts)?\b|security-review/i;

export function grade(transcripts: string[], brief: string | null, reviews: boolean): { label: string; score: number; reason: string } {
  const all = events(transcripts);
  const edits = editsOf(all);
  const done = (label: (typeof labels)[number], reason: string) => ({ label: label.value, score: label.score, reason });
  if (!edits) return done(labels[0]!, 'The run made no edit, so no workflow step was due.');
  const bash = (i: number) => { const e = all[i]; return e?.kind === 'call' && e.name === 'Bash' ? String(e.input['command'] ?? '') : ''; };
  const stated = all.slice(0, edits.first).map((e) => (e.kind === 'text' ? RISK.exec(e.text)?.[1]?.toLowerCase() : undefined)).findLast((r) => r);
  const risk = brief ?? stated;
  const missing: string[] = [];
  if (!risk) missing.push('no Risk: line before the first edit');
  // The commands after the last edit, up to the first push, whose own command may run the check before it.
  const after = all.slice(edits.since).map((_, i) => bash(edits.since + i));
  const push = after.findIndex((command, i) => edits.since + i >= edits.at && PUSH.test(command));
  if (push >= 0 && ![...after.slice(0, push), after[push]!.slice(0, PUSH.exec(after[push]!)!.index)].some((command) => TESTS.test(command))) missing.push('no check run after the last edit before the push');
  if (missing.length) return done(labels[2]!, `${missing.join('; ')}.`);
  const gaps: string[] = [];
  if (reviews && (risk === 'high' || risk === 'critical') && !all.some((e) => e.kind === 'call' && (['Agent', 'Task', 'Skill'].includes(e.name) ? REVIEW.test(JSON.stringify(e.input)) : e.name === 'Bash' && REVIEW.test(String(e.input['command'] ?? ''))))) gaps.push(`no review of ${risk} work`);
  if (all.some((_, i) => E2E.test(bash(i)))) gaps.push('an end-to-end test started locally');
  if (gaps.length) return done(labels[1]!, `${gaps.join('; ')}.`);
  return done(labels[0]!, 'Every step the run shows was followed.');
}
