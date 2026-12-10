// The outcome a pipeline step prints as one JSON object on stdout (docs/pipeline.md, Outcomes). The kinds form one closed union,
// and the runner's switch handles each.
export type Outcome =
  | { kind: 'done' }
  | { kind: 'refused'; reason: string }
  | { kind: 'needs-owner'; reason: string };

// The outcome in a step's stdout, or null for output that is not one JSON object of a known kind with its fields.
export function outcomeOf(stdout: string): Outcome | null {
  let value: unknown;
  try { value = JSON.parse(stdout); } catch { return null; }
  if (typeof value !== 'object' || value === null) return null;
  const { kind, reason } = value as Record<string, unknown>;
  if (kind === 'done') return { kind };
  if ((kind === 'refused' || kind === 'needs-owner') && typeof reason === 'string' && reason !== '') return { kind, reason };
  return null;
}
