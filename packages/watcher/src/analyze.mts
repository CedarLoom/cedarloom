// The weekly analysis (docs/monitor.md#weekly-analysis), the flow builtin/analyze, without I/O: the mishap causes it skips, the data its
// step reads and the issue drafts the watcher files from its result.
import { ready } from '@cedarloom/shared/issue-text';
import { names, publicProblem } from './plan.mts';
import { fenced } from './merge/comments.mts';

// The most drafts of one run the watcher files.
const MAX_DRAFTS = 3;
// The statuses of a cause the owner decided on in the kaizen skill (mishap.mts status).
const DECIDED = ['accepted', 'declined', 'done'];
// The most characters of one section of the data, and of the cause files together: a script step's output holds 1 MiB.
const MAX_DATA = 100_000, MAX_FILES = 400_000;
// The most characters of an issue title, and of a draft's body, below GitHub's 65,536 with the lines the watcher adds.
const MAX_TITLE = 200, MAX_BODY = 60_000;

// A cause of mishap.mts list --json, and an open issue of the repository the analysis runs in.
export type Cause = { slug: string; status: string; returned: boolean };
export type OpenIssue = { number: number; title: string; body: string };

// The causes the analysis skips, each with why: one the owner decided on (accepted, declined or done) and that has not returned, or one
// an open issue names by its slug.
export function skipped(causes: Cause[], open: OpenIssue[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const c of causes) {
    const issue = open.find((i) => names(`${i.title}\n${i.body}`, c.slug));
    if (DECIDED.includes(c.status) && !c.returned) out.set(c.slug, `status ${c.status}`);
    else if (issue) out.set(c.slug, `open issue #${issue.number} names it`);
  }
  return out;
}

const cut = (text: string, max = MAX_DATA) => (text.length > max ? `${text.slice(0, max)}\n(Cut at ${max} characters.)` : text);
// Without addressedRate, whose keys are review bot logins (including private repositories) outside privateNames.
function withoutBots(measures: string): string {
  const data = JSON.parse(measures) as Record<string, unknown>;
  if (!Object.hasOwn(data, 'addressedRate')) return measures;
  const { addressedRate: _, ...rest } = data;
  return JSON.stringify(rest, null, 2);
}

// The data the run's step reads. list: mishap.mts list --json, with the skipped causes left out; files: each cause file of list; measures
// and rows: kaizen.mts of the last 7 days, without and with --rows.
export function analysisData({ list, files, measures, rows, health }: { list: string; files: { slug: string; text: string }[]; measures: string; rows: string; health: string }): string {
  return [
    '## Mishap causes (`mishap.mts list --json`)',
    '',
    fenced(cut(list)),
    '',
    '## Cause files',
    '',
    cut(files.map((f) => `### ${f.slug}\n\n${fenced(cut(f.text))}\n`).join('\n'), MAX_FILES),
    '## Measures of the last 7 days (`kaizen.mts`)',
    '',
    fenced(cut(withoutBots(measures))),
    '',
    '## Jobs of the last 7 days (`kaizen.mts --rows`)',
    '',
    fenced(cut(rows)),
    '',
    '## Health checks of this machine (`health.mts --json`)',
    '',
    fenced(cut(health)),
  ].join('\n');
}

type Draft = { slug: string; title: string; body: string };

// The issue body of a draft: its body, then the line that names its cause, which a later run's skipped() finds.
export const draftBody = (d: Draft) => `${d.body.trim()}\n\nMishap cause: \`${d.slug}\``;

// Why draft d, the i-th of a result, is not filed, or null (toFile); file: the drafts before it that are filed.
function notFiled(i: number, slug: string | null, d: Record<string, unknown>, { causes, skip, hidden, file }: { causes: string[]; skip: Map<string, string>; hidden: string[]; file: Draft[] }): string | null {
  if (i >= MAX_DRAFTS) return `over the cap of ${MAX_DRAFTS} drafts`;
  if (slug === null || typeof d['title'] !== 'string' || typeof d['body'] !== 'string') return 'no draft: slug, title and body must be text';
  const draft: Draft = { slug, title: d['title'].trim(), body: d['body'] };
  if (!causes.includes(slug)) return 'names no cause of the mishap log';
  const skipping = skip.get(slug);
  if (skipping) return `skipped: ${skipping}`;
  if (file.some((f) => f.slug === slug)) return 'a second draft of its cause';
  if (!draft.title || draft.title.length > MAX_TITLE || /[\r\n]/.test(draft.title)) return `its title is not one line of 1 to ${MAX_TITLE} characters`;
  if (draft.body.length > MAX_BODY) return `its body is over ${MAX_BODY} characters`;
  const unfit = publicProblem(`${draft.title}\n${draft.body}`, hidden);
  if (unfit) return unfit;
  const problems = ready(draftBody(draft));
  return problems.length ? `fails the ready check: ${problems.join('; ')}` : null;
}

// The drafts of a run's result to file, in order, and why each other one is not filed. causes: the slugs of the mishap log's causes at the
// run's end; skip: skipped() then; private: the names other than its repository's a draft must not name (privateNames in
// runs.mts). Only the first MAX_DRAFTS drafts count; each must name a cause of the log that is not skipped and no other draft named,
// hold a one-line title and a body of at most MAX_BODY characters, name no local path or private name, mention no login and pass the ready check.
export function toFile(drafts: unknown[], { causes, skip, private: hidden }: { causes: string[]; skip: Map<string, string>; private: string[] }): { file: Draft[]; dropped: { slug: string | null; why: string }[] } {
  const file: Draft[] = [], dropped: { slug: string | null; why: string }[] = [];
  for (const [i, raw] of drafts.entries()) {
    const d = raw !== null && typeof raw === 'object' ? raw as Record<string, unknown> : {};
    const slug = typeof d['slug'] === 'string' ? d['slug'] : null;
    const why = notFiled(i, slug, d, { causes, skip, hidden, file });
    if (why) dropped.push({ slug, why });
    else file.push({ slug: slug as string, title: (d['title'] as string).trim(), body: d['body'] as string });
  }
  return { file, dropped };
}
