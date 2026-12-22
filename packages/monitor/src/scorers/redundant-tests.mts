// The no-test-file answer of the redundant-tests rubric scorer: a run that edited no test file adds no test, so the rubric's answer
// is justified with no judge call. null where it did, and the judge grades.
import { events, isEdit } from './transcript.mts';

const TEST_FILE = /(?:^|\/)(?:tests?|__tests__|specs?)\/|(?:^|\/)test_[^/]*$|[._-](?:test|spec)\.[^/]+$/i;

export function untouched(transcripts: string[]): { label: string; score: number; reason: string } | null {
  const touched = events(transcripts).some((e) => e.kind === 'call' && isEdit(e) && TEST_FILE.test(String(e.input['file_path'] ?? e.input['notebook_path'] ?? '')));
  return touched ? null : { label: 'justified', score: 1, reason: 'The run edited no test file, so it added no test.' };
}
