import type { Refusal } from '@cedarloom/core';

/** What a use case gets from a read: the value, or the refusal that stops it and the error behind it, if any. */
export type Opened<T> = { ok: true; value: T } | { ok: false; refusal: Refusal; cause?: unknown };
