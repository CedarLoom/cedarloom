// How a command of cedarloom fails: with an exit status and, for --json, a code (packages/shared/src/failure.mts).
import { type Coded, Failure } from '@cedarloom/shared/failure';
import { Usage } from './arguments.mts';

const FAILED: Coded = { code: 'failed', params: {} };
// A failure with an exit status of its own. A script that wrote its text to stderr itself leaves message empty.
export class Ended extends Failure {
  readonly status: number;
  constructor(status: number, error: Coded = FAILED, message = '') {
    super(message, error);
    this.status = status;
  }
}
export const statusOf = (e: unknown) => (e instanceof Usage ? 2 : e instanceof Ended ? e.status : 1);
// The code --json prints for what a command threw.
export const codedOf = (e: Error): Coded => (e instanceof Usage ? { code: 'usage', params: { reason: e.message } } : e instanceof Failure ? e.error : FAILED);
