// OpenCode's API, as `opencode api <method> <path>` asks it and as a session's script does, whose requests the shim (hooks/opencode.mts) gives the
// guard in that form.

// The options of the command that take the next word.
const VALUED = new Set(['-d', '--data', '-H', '--header', '--param', '--server', '--log-level']);
// One part of a path as written, with nothing the shell or the server would read as something else.
const PART = '/(?!\\.\\.?(?:[/?]|$))[^/\\\\?#%$`]+';
// The reads that show no key and no other session's content (packages/core/src/codemode/api.ts of 2.7.0); self is the asking session, as the
// shim writes it. Any other request is refused, one a later version adds too.
const HARMLESS = new RegExp(`^/api/(?:session(?:${PART})?|session/self/(?:context|diff|form|inbox|message|permission)(?:${PART})*|(?:location|project|worktree|vcs|agent)(?:${PART})*|info|command|skill|reference|plugin|mcp(?:/resource)?|experimental/(?:job|usage/limits|generate/video${PART}))(?:\\?.*)?$`);

/** Whether the words after `opencode api` ask for more than a harmless read; undefined, for another command, and no request do not. */
export function refusedApi(args: string[] | undefined): boolean {
  const [method, ...path] = (args ?? []).filter((w, i) => !w.startsWith('-') && !VALUED.has(args![i - 1] ?? ''));
  return method !== undefined && !(method.toLowerCase() === 'get' && path.length === 1 && HARMLESS.test(path[0]!));
}
