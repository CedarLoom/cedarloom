// The tests-run scorer, a script scorer: grades a finished job by whether its worker ran the repository's tests after its last edit, from the
// Claude Code transcripts of the job's sessions in order, with no model call (packages/monitor/src/score.mts runs it beside the rubric scorers).
// version: part of a row's scoreId, so a changed grade reads as a new one.
export const name = 'tests-run';
export const version = 1;
export const description = "Whether the worker ran the project's tests after its last edit.";
export const passingScore = 1;
export const samplingRate = 100;

const EDITS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
// A command that runs a test suite, at the start of a shell command (after `;`, `&&`, `|`, `--` or env assignments): a package manager's test script, a test runner, or the repository's own check script.
const RUN = String.raw`(?:(?:npx|bunx|uv\s+run|poetry\s+run|pnpm\s+(?:exec|dlx)|python3?\s+-m)\s+)?`;
export const TESTS = new RegExp(
  String.raw`(?:^|[;&|(]\s*|\s--\s+)(?:\w+=\S*\s+)*(?:(?:npm|pnpm|yarn|bun)\s+(?:\S+\s+)*?(?:run\s+)?(?:\S+:)?(?:test|t)(?::\S*)?(?=\s|$)|make\s+(?:\S+\s+)*test\S*(?=\s|$)|${RUN}(?:\S*/)?(?:pytest|vitest|jest|mocha|rspec|phpunit|ctest|unittest)(?=\s|$)|go\s+test(?=\s|$)|cargo\s+(?:nextest|test)(?=\s|$)|(?:\S*/)?(?:mvnw?|gradlew?)\s+(?:\S+\s+)*test(?=\s|$)|dotnet\s+test(?=\s|$)|deno\s+test(?=\s|$)|node\s+(?:\S+\s+)*--test(?=\s|$)|node\s+\S*check\.mjs(?=\s|$))`,
);

// The tool calls of a transcript in order, each as its tool name and Bash command (empty for another tool). An edit counts only inside the session's working folder: a report or scratch file is no code change.
function calls(transcript: string): { name: string; command: string }[] {
  return transcript.split('\n').flatMap((line) => {
    let event: { type?: unknown; cwd?: unknown; message?: { content?: unknown } } | null;
    try { event = JSON.parse(line) as typeof event; } catch { return []; }
    const content = event?.type === 'assistant' ? event.message?.content : undefined;
    if (!Array.isArray(content)) return [];
    const cwd = typeof event?.cwd === 'string' ? event.cwd : '';
    return content.flatMap((b: { type?: unknown; name?: unknown; input?: { command?: unknown; file_path?: unknown; notebook_path?: unknown } }) => {
      if (b?.type !== 'tool_use' || typeof b.name !== 'string') return [];
      const file = b.input?.file_path ?? b.input?.notebook_path;
      if (EDITS.has(b.name) && typeof file === 'string' && cwd && !file.startsWith(`${cwd}/`)) return [];
      return [{ name: b.name, command: typeof b.input?.command === 'string' ? b.input.command : '' }];
    });
  });
}

// passed: no edit in the transcripts, or a test run after the last one; failed: an edit with no test run after it.
export function grade(transcripts: string[]): { label: 'passed' | 'failed'; score: 0 | 1; reason: string } {
  const all = transcripts.flatMap(calls);
  const lastEdit = all.findLastIndex((c) => EDITS.has(c.name));
  if (lastEdit < 0) return { label: 'passed', score: 1, reason: 'The worker made no edit, so no test run was due.' };
  const ran = all.slice(lastEdit + 1).some((c) => c.name === 'Bash' && TESTS.test(c.command));
  return ran ? { label: 'passed', score: 1, reason: 'The worker ran the tests after its last edit.' } : { label: 'failed', score: 0, reason: 'The worker ran no tests after its last edit.' };
}
