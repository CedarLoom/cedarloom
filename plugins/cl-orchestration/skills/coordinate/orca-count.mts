// The Orca count of working workers that the pick precheck takes (orca.md, Host limit): the in-progress rows of every run, without Claude Code workers whose terminal is closed, plus the starts held at a dialog in the project's worktrees.
// Worker lists and terminal lists as `orca orchestration worker-list --full` and `orca terminal list` print them with --json: worker-list --full pages with result.page.nextCursor, taking --cursor.

type Run = (cwd: string, cmd: string, args: string[]) => string;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

// The result of one Orca command printed with --json; a failure, a refusal or another shape throws.
function result(run: Run, cwd: string, orca: string, args: string[]): Record<string, unknown> {
  const page: unknown = JSON.parse(run(cwd, orca, args));
  if (!isRecord(page) || page['ok'] !== true || !isRecord(page['result'])) throw new Error(`orca ${args.slice(0, 2).join(' ')} printed no result`);
  return page['result'];
}

// Every entry of a paged list, its pages read until no cursor follows; a cursor seen before throws.
function pages(read: (cursor: string | undefined) => { items: unknown; next: unknown }, what: string): unknown[] {
  const items: unknown[] = [], seen = new Set<string>();
  for (let cursor: string | undefined; ;) {
    const page = read(cursor);
    if (!Array.isArray(page.items)) throw new Error(`orca ${what} printed no list`);
    items.push(...page.items);
    if (page.next === undefined || page.next === null) return items;
    if (typeof page.next !== 'string' || seen.has(page.next)) throw new Error(`orca ${what} printed no new cursor`);
    seen.add(page.next);
    cursor = page.next;
  }
}

const after = (cursor: string | undefined) => (cursor === undefined ? [] : ['--cursor', cursor]);

// { working, running }: working counts the host's workers, running those of them in a worktree of the project's clones (`git worktree list --porcelain`). run(cwd, cmd, args) gives stdout or throws.
export function orcaCount(orca: string, clones: string[], run: Run): { working: number; running: number } {
  const cwd = clones[0] ?? '/';
  const rows = pages((cursor) => {
    const r = result(run, cwd, orca, ['orchestration', 'worker-list', '--json', '--full', '--limit', '100', ...after(cursor)]);
    // `orca orchestration worker-list --help`: without --run the list covers "every Run when there is no binding; the receipt reports which in scope.source".
    if (!isRecord(r['scope']) || r['scope']['source'] !== 'all') throw new Error('orca worker-list printed no list of every run');
    return { items: r['workers'], next: isRecord(r['page']) ? r['page']['nextCursor'] : undefined };
  }, 'worker-list').map((w) => {
    const p = isRecord(w) ? w['projection'] : undefined;
    const space = isRecord(p) ? p['workspace'] : undefined;
    const workspace = space === null ? null : isRecord(space) ? space['id'] : undefined;
    const terminal = isRecord(w) ? w['agentTerminalHandle'] : undefined;
    // A dispatch that failed before it started has no workspace, terminal or provider.
    if (!isRecord(p) || typeof p['outcome'] !== 'string' || !(workspace === null || typeof workspace === 'string') || !(terminal === null || typeof terminal === 'string')) throw new Error('orca worker-list printed a row without outcome, workspace or terminal');
    const agent = isRecord(p['provider']) ? p['provider']['id'] : undefined;
    return { outcome: p['outcome'], agent, terminal, path: workspace === null ? null : workspace.slice(workspace.indexOf('::') + 2) };
  });
  const listed = result(run, cwd, orca, ['terminal', 'list', '--json', '--limit', '10000']);
  if (listed['truncated'] !== false || !Array.isArray(listed['terminals'])) throw new Error('orca terminal list printed no whole list');
  const terminals = (listed['terminals'] as unknown[]).map((t) => {
    if (!isRecord(t) || typeof t['handle'] !== 'string') throw new Error('orca terminal list printed a terminal without a handle');
    return { handle: t['handle'], path: t['worktreePath'] };
  });
  const open = new Set(terminals.map((t) => t.handle));
  const lists = clones.map((clone) => run(clone, 'git', ['-C', clone, 'worktree', 'list', '--porcelain']).split('\n').filter((line) => line.startsWith('worktree ')).map((line) => line.slice('worktree '.length)));
  const trees = new Set(lists.flat());
  // The first entry is the clone itself, where owner shells run; a held start is always in a worktree `orca worktree create` made.
  const made = new Set(lists.flatMap((list) => list.slice(1)));
  // A closed terminal ends a Claude Code worker on a terminal the project bot made (term_), whose row often names no provider; a structured worker's terminal is never listed.
  const counted = rows.filter((r) => r.outcome === 'in_progress' && !(r.agent !== 'codex' && r.terminal?.startsWith('term_') && !open.has(r.terminal)));
  const named = new Set(rows.map((r) => r.terminal));
  const held = terminals.filter((t) => typeof t.path === 'string' && made.has(t.path) && !named.has(t.handle)).length;
  return { working: counted.length + held, running: counted.filter((r) => r.path !== null && trees.has(r.path)).length + held };
}
