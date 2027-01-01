// The events of Claude Code transcripts in order, for the script scorers: an assistant's text, a tool call with its input, and a
// tool result with whether it failed. A call is `own` unless it edits a file outside the session's working folder (a report or scratch
// file) or under its .cedarloom/ folder (a flow step's hand-over files).
export type Event =
  | { kind: 'text'; text: string }
  | { kind: 'call'; id: string; name: string; input: Record<string, unknown>; own: boolean }
  | { kind: 'result'; id: string; error: boolean };

const EDITS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const isEdit = (e: Event): boolean => e.kind === 'call' && e.own && EDITS.has(e.name);

export function events(transcripts: string[]): Event[] {
  return transcripts.flatMap((transcript) => transcript.split('\n').flatMap((line): Event[] => {
    let event: { type?: unknown; cwd?: unknown; message?: { content?: unknown } } | null;
    try { event = JSON.parse(line) as typeof event; } catch { return []; }
    const content = event?.message?.content;
    if (!Array.isArray(content) || (event?.type !== 'assistant' && event?.type !== 'user')) return [];
    const cwd = typeof event.cwd === 'string' ? event.cwd : '';
    return content.flatMap((b: { type?: unknown; text?: unknown; id?: unknown; name?: unknown; input?: Record<string, unknown>; tool_use_id?: unknown; is_error?: unknown }): Event[] => {
      if (event?.type === 'assistant' && b?.type === 'text' && typeof b.text === 'string') return [{ kind: 'text', text: b.text }];
      if (event?.type === 'assistant' && b?.type === 'tool_use' && typeof b.name === 'string') {
        const input = b.input ?? {};
        const file = input['file_path'] ?? input['notebook_path'];
        return [{ kind: 'call', id: String(b.id), name: b.name, input, own: !(EDITS.has(b.name) && typeof file === 'string' && cwd && (!file.startsWith(`${cwd}/`) || file.startsWith(`${cwd}/.cedarloom/`))) }];
      }
      if (event?.type === 'user' && b?.type === 'tool_result') return [{ kind: 'result', id: String(b.tool_use_id), error: b.is_error === true }];
      return [];
    });
  }));
}

const COMMIT = /(?:^|[;&|(\n]\s*)git\s+(?:-[Cc]\s+\S+\s+|-(?:[^\sCc]|[Cc]\S)\S*\s+)*commit(?![\w-])/;
// A command of a call that cannot be the edit a commit holds: git's own, a change of folder or an assignment.
const NO_WRITE = /^\s*(?:\w+=\S*(?:\s+|$))*(?:(?:git|cd)\s|$)/;

// Where a run's edits show in its events, null without one: first and at, the first and the last call that shows one; since, from where a
// test run has seen them all. An edit tool's call shows its edit. A git commit shows what a shell command wrote, at any time since the
// commit before it, so only a run after that commit counts.
// shortcut: a commit counts once any command since the last one could write (NO_WRITE), and a shell edit no commit holds is not seen.
export function editsOf(all: Event[]): { first: number; at: number; since: number } | null {
  let first = -1, at = -1, since = 0, committed = -1, wrote = false;
  all.forEach((e, i) => {
    const edited = () => { if (first < 0) first = i; at = i; };
    if (isEdit(e)) { edited(); since = i + 1; return; }
    if (e.kind !== 'call' || e.name !== 'Bash') return;
    const command = String(e.input['command'] ?? '');
    const commit = COMMIT.exec(command);
    // What follows the commit in its call, as its message, is no edit it holds.
    wrote ||= command.slice(0, commit?.index).split(/&&|\|\||[;\n]/).some((part) => !NO_WRITE.test(part));
    if (!commit) return;
    if (wrote) { edited(); since = Math.max(since, committed + 1); }
    committed = i;
    wrote = false;
  });
  return at < 0 ? null : { first, at, since };
}
