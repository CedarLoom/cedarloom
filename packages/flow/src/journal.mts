// The public entry of the run journal (docs/decisions/0013-flow-templates-and-run-journal.md): append-only, schema-checked events in
// $XDG_STATE_HOME/cedarloom/watcher/runs/<runId>/journal.jsonl, one pure reducer to a run's state, generation-fenced claims, artifacts and
// the folding into tasks.jsonl, scores.jsonl and proposals.jsonl.
export {
  type StepOutcome,
  type GateDecision,
  type Byline,
  DISMISS_TYPES,
  type DismissType,
  dismissalReturns,
  type JournalEventPayload,
  type JournalEvent,
  type StepPlace,
  atPlace,
  type VerdictState,
  type QuestionState,
  type GateState,
  type WorkerFailure,
  type RunState,
  FINDING_ANSWERS,
  type FindingAnswer,
  MAX_ANSWER,
  type Stage,
  isStage,
} from './journal-records.mts';
export {
  MAX_ARTIFACT_BYTES,
  DEDUP_KEY,
  MAX_CHAIN_DEPTH,
  isValidIsoTimestamp,
  isAccount,
  isComputer,
  validateRunId,
  MAX_SUMMARY,
  checkSummary,
  validateJournalEvent,
} from './journal-schema.mts';
export { reduceRun, effectiveClaimKeys, taskGeneration } from './journal-state.mts';
export { type JournalOptions, runsRoot, runDir, journalPath, artifactsDir } from './journal-files.mts';
export {
  type ReadJournalResult,
  type ActiveClaim,
  type UnreadableRun,
  readJournal,
  ArtifactRefused,
  readArtifact,
  readTaskGeneration,
  listRuns,
  activeClaims,
} from './journal-read.mts';
export { appendEvent, recordArtifact, acquireClaim, releaseClaim } from './journal-write.mts';
export { foldRunToIndexes } from './journal-fold.mts';
