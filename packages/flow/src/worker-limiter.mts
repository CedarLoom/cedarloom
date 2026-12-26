// The worker limit of a flow run in one process.
import { FlowValidationError } from '@cedarloom/config/flow';

// Bounded concurrency pool counting every parallel branch and fan-out target against worker limits.
export class WorkerLimiter {
  readonly limit: number;
  private active = 0;
  private peak = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(limit: number) {
    if (!Number.isSafeInteger(limit) || limit < 1) {
      throw new FlowValidationError('maxWorkers must be a positive integer');
    }
    this.limit = limit;
  }

  get inFlight(): number {
    return this.active;
  }

  get peakActive(): number {
    return this.peak;
  }

  async acquire(): Promise<() => void> {
    if (this.active < this.limit && this.waiters.length === 0) {
      this.active++;
    } else {
      await new Promise<void>((resolveWait) => {
        this.waiters.push(resolveWait);
      });
    }
    if (this.active > this.peak) this.peak = this.active;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.waiters.shift();
      if (next) {
        // Transfer the active slot directly to the next FIFO waiter so no newcomer can slip past the limit.
        next();
      } else {
        this.active--;
      }
    };
  }
}
