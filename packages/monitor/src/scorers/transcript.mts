// The events of Claude Code transcripts in order, for the script scorers: an assistant's text, a tool call with its input, and a
// tool result with whether it failed. A call is `own` unless it edits a file outside the session's working folder (a report or scratch
// file) or under its .cedarloom/ folder (a flow step's hand-over files).
export type Event =
  | { kind: 'text'; text: string }
  | { kind: 'call'; id: string; name: string; input: Record<string, unknown>; own: boolean }
  | { kind: 'result'; id: string; error: boolean };

const EDITS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
export const isEdit = (e: Event): boolean => e.kind === 'call' && e.own && EDITS.has(e.name);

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
