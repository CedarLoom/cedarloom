import type { ApprovalOption, Inbox } from '@cedarloom/core';
import { z } from 'zod';
import { runnerOf } from './process-output.ts';
import { type RepositoriesRequest, repositoriesOf } from './repositories.ts';
import { type Answer, stopped } from './workflows.ts';

const Questions = z.array(
  z.object({ number: z.number().int().positive(), title: z.string(), url: z.string(), body: z.string() }),
);

const WHAT = /^What:[ \t]*(\S.*?)\s*$/m;
const ROW = /^\s*\|(.*)\|\s*$/;
// An option row's first cell: (a) <option>
const OPTION = /^\(([a-z])\)\s*(.*)$/;
const RECOMMENDED = /\s*\(Recommended\)$/;

// A table row's cells, or null for a line that is no row; \| is a pipe inside a cell.
const cellsOf = (line: string): string[] | null =>
  ROW.exec(line)?.[1]
    ?.split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replaceAll('\\|', '|')) ?? null;

/**
 * The What line and the lettered options of an owner question's body, or null when it has no such layout: each option
 * row holds the option, its impact and its trade-off.
 */
const approvalLayout = (body: string): { what: string; options: ApprovalOption[] } | null => {
  const what = WHAT.exec(body)?.[1];
  const rows = body.split(/\r?\n/).flatMap((line) => {
    const cells = cellsOf(line);
    const [, id, text] = OPTION.exec(cells?.[0] ?? '') ?? [];
    return cells === null || id === undefined || text === undefined ? [] : [{ id, text, cells }];
  });
  const options: ApprovalOption[] = [];
  for (const { id, text, cells } of rows) {
    const [, impact, tradeOff] = cells;
    if (cells.length !== 3 || impact === undefined || tradeOff === undefined) return null;
    options.push({ id, text: text.replace(RECOMMENDED, ''), impact, tradeOff, recommended: RECOMMENDED.test(text) });
  }
  const unique = new Set(options.map(({ id }) => id)).size === options.length;
  return what === undefined || options.length === 0 || !unique ? null : { what, options };
};

/** The open cl:needs-human issues of each repository, read through gh. */
export const inbox = (request: RepositoriesRequest): Answer<Inbox> => {
  const run = runnerOf(request.exec, request.cwd);
  const repositories = repositoriesOf(run, request.repositories);
  if ('refusal' in repositories) return stopped([repositories.refusal]);
  const entries: Inbox['entries'] = [];
  for (const repository of repositories.value) {
    const args = ['issue', 'list', '-R', repository, '--label', 'cl:needs-human', '--state', 'open', '--limit', '1000'];
    const listed = run.json('gh', [...args, '--json', 'number,title,url,body'], Questions);
    if ('refusal' in listed) return stopped([listed.refusal]);
    for (const { body, ...issue } of listed.value) {
      const layout = approvalLayout(body);
      entries.push(
        layout === null
          ? { kind: 'text', repository, ...issue, text: body }
          : { kind: 'approval', repository, ...issue, ...layout },
      );
    }
  }
  return { result: { entries }, findings: [], refusals: [] };
};
