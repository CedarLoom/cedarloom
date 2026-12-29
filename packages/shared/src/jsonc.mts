/** A JSON text, also with comments and trailing commas (OpenCode's), as its reader takes it, or undefined. */
export function json(text: string): unknown {
  try { return JSON.parse(text); } catch { /* with comments, or none */ }
  // A string or comment without its end runs to the end of the text, so none is looked at twice; such a comment stays, as no reader takes it.
  const bare = text.replace(/("(?:\\[^]|[^"\\])*"?)|\/\/[^\n]*|\/\*(?:[^*]|\*(?!\/))*(\*\/)?/g, (all: string, string?: string, end?: string) => string ?? (all.startsWith('/*') && !end ? all : '')).replace(/("(?:\\[^]|[^"\\])*"?)|,(?=\s*[}\]])/g, '$1');
  try { return JSON.parse(bare); } catch { return undefined; }
}
