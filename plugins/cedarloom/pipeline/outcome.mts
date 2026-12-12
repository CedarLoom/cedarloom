// The outcome a pipeline step prints as one JSON object on stdout (docs/pipeline.md, Outcomes): one closed union of kinds.
export type Outcome =
  | { kind: 'done' }
  | { kind: 'refused'; reason: string };
