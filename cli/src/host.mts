// The cedarloom command's host calls, through the installed plugin's packages/providers/src/call.mts: each is one repository or issue provider
// operation, JSON in and out, on the providers the repository's config names.
import { gate, started } from './process.mts';

export type Capability = 'repository' | 'issues';
type Call = { repo: string | null; args: unknown[] };
// Calls per process at most, and processes at once: each is a Node process whose calls run one after another, so a list is spread over
// all of them.
const BATCH = 10, PROCESSES = 4;
const callGate = gate(PROCESSES);

// The answers of calls of operation, in order: each call's result, or an Error with its first error line. A process that fails fails
// each of its calls, with the first line of its stderr that names an error (Node puts the failed file's location first), else its first.
export async function calls<T>(script: string, capability: Capability, operation: string, list: Call[]): Promise<(T | Error)[]> {
  const size = Math.min(BATCH, Math.ceil(list.length / PROCESSES));
  const parts = Array.from({ length: Math.ceil(list.length / size) || 0 }, (_, i) => list.slice(i * size, i * size + size));
  const answered = await Promise.all(parts.map(async (part) => {
    const out = await callGate(() => started(process.execPath, [script, capability, operation], { timeout: 120_000 * part.length, killSignal: 'SIGKILL', input: JSON.stringify(part) }));
    let answers: unknown;
    try { answers = JSON.parse(out.stdout); } catch { /* the failure below */ }
    if (out.status !== 0 || !Array.isArray(answers) || answers.length !== part.length) {
      const lines = out.stderr.split('\n');
      const failed = new Error(`${capability} ${operation}: ${lines.find((l) => /^\w*Error\b/.test(l)) || lines[0] || `exit status ${out.status}`}`);
      return part.map(() => failed);
    }
    return (answers as ({ value: T } | { error: string })[]).map((a) => ('error' in a ? new Error(`${capability} ${operation}: ${a.error}`) : a.value));
  }));
  return answered.flat();
}

// The result of one call; its error thrown.
export async function call<T>(script: string, capability: Capability, operation: string, repo: string | null, ...args: unknown[]): Promise<T> {
  const [answer] = await calls<T>(script, capability, operation, [{ repo, args }]);
  if (answer instanceof Error) throw answer;
  return answer as T;
}
