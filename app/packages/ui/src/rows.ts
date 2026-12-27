import { useEffect, useEffectEvent } from 'react';

import { singleKeys } from './single-keys.ts';
import { pressedAlone } from './typing.ts';

// A list's row is `[data-row]`, what opens it `[data-opens]`, and its tick box stands in `[data-pick]`.
const OPENS = '[data-opens]';
const TICK = '[data-pick] input[type="checkbox"]';
// What keeps its own action when clicked inside a row.
const OWN = 'a, button, input, select, textarea, label, summary, pre, [role="button"], [data-pick]';
const STEPS: Record<string, number> = { j: 1, k: -1 };

// The focus comes into the row, so a dialog it opens gives it back there.
const open = (row: Element): boolean => {
  const opener = row.querySelector<HTMLElement>(OPENS);
  if (!row.contains(document.activeElement)) opener?.focus({ preventScroll: true });
  opener?.click();
  return opener !== null;
};

// What of a row j and k focus: what opens it, else its box, so x reaches a row that opens nothing.
const stopOf = (row: Element | undefined): HTMLElement | null =>
  row?.querySelector<HTMLElement>(OPENS) ?? row?.querySelector<HTMLElement>(TICK) ?? null;

const move = (rows: readonly HTMLElement[], at: number, step: number): boolean => {
  const stop = stopOf(rows[at === -1 ? 0 : Math.min(Math.max(at + step, 0), rows.length - 1)]);
  stop?.focus();
  return stop !== null;
};

// The box of the focused row, ticked or cleared.
const tickRow = (row: HTMLElement | undefined): boolean => {
  const tick = row?.querySelector<HTMLInputElement>(TICK) ?? null;
  tick?.click();
  return tick !== null;
};

// Whether the key did something to the rows of the page.
const pressed = (key: string): boolean => {
  const rows = [...document.querySelectorAll<HTMLElement>('main [data-row]')].filter((one) => stopOf(one) !== null);
  const focus = document.activeElement;
  const at = rows.findIndex((one) => one.contains(focus));
  const row = rows[at];
  // Enter on a link or button in a row stays its own.
  if (key === 'Enter') return row !== undefined && focus?.matches(TICK) === true && open(row);
  if (!singleKeys()) return false;
  if (key === 'x') return tickRow(row);
  const step = STEPS[key];
  return step !== undefined && move(rows, at, step);
};

/** A click on a row opens it, and `j`, `k`, Enter and `x` move along the rows of the page, open and tick them. */
export const useRows = (): void => {
  const onKeyDown = useEffectEvent((event: KeyboardEvent): void => {
    if (event.defaultPrevented || !pressedAlone(event)) return;
    if (pressed(event.key)) event.preventDefault();
  });
  const onClick = useEffectEvent((event: MouseEvent): void => {
    const target = event.target instanceof Element ? event.target : null;
    if (target === null || target.closest(OWN) !== null || window.getSelection()?.toString() !== '') return;
    const row = target.closest('[data-row]');
    if (row !== null) open(row);
  });
  useEffect(() => {
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('click', onClick);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('click', onClick);
    };
  }, []);
};
