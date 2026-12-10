// A gh or git call that reaches the network: a transient error retries up to 3 times, 2, 4 and 8 seconds apart (docs/pipeline.md).
// Only such calls go through here, never a session start.
import { setTimeout as sleep } from 'node:timers/promises';

const WAITS = [2_000, 4_000, 8_000];
// git's and gh's wording for a lost or refused connection, a timeout and a server error. A rate limit or an auth error is none.
const TRANSIENT = /Could not resolve host|no such host|Failed to connect to|error connecting to|Connection (?:timed out|refused|reset)|connection reset by peer|Operation timed out|i\/o timeout|TLS handshake timeout|unexpected EOF|early EOF|hung up unexpectedly|RPC failed|HTTP 50[0234]|returned error: 50[0234]/i;

const transient = (e: unknown) => (e as { code?: string }).code === 'ETIMEDOUT' || TRANSIENT.test(String((e as { stderr?: string }).stderr || (e as Error).message));

export async function retried<T>(call: () => T): Promise<T> {
  for (const ms of WAITS) {
    try { return call(); } catch (e) {
      if (!transient(e)) throw e;
      console.error(`a transient network error, retry in ${ms / 1000} s`);
      await sleep(ms);
    }
  }
  return call();
}
