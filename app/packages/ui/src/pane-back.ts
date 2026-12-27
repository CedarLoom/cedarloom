import { useEffect, useEffectEvent, useRef } from 'react';
import { NARROW } from './media-query.ts';

// The panes that own an entry of the browser's history now, by how many such entries lie one on the other.
const owned = new Set<number>();

// How many entries of panes lie at the end of the history.
const depth = (): number => {
  const state: unknown = window.history.state;
  return typeof state === 'object' && state !== null && 'panes' in state && typeof state.panes === 'number'
    ? state.panes
    : 0;
};

// The router's own state stays in the entry and the router is not told, so the page keeps its scroll and its fields.
const push = (): void =>
  History.prototype.pushState.call(window.history, { ...window.history.state, panes: depth() + 1 }, '');

// Leaves the entries at the end whose pane closed.
const settle = (): void => {
  const last = depth();
  let left = last;
  while (left > 0 && !owned.has(left)) left -= 1;
  if (left < last) window.history.go(left - last);
};

/**
 * Closes a pane by the browser's Back where it fills a narrow window, and gives what its own controls close it with.
 * `linked`: the address names the pane, so its opening is an entry already.
 */
export const useBackCloses = (onClose: () => void, linked: boolean): (() => void) => {
  const own = useRef<number | null>(null);
  const closed = useEffectEvent(onClose);
  useEffect(() => {
    if (linked || !window.matchMedia(NARROW).matches) return undefined;
    // The entry of a pane this one replaces, or of the page before a reload, is taken over.
    if (depth() === 0 || owned.has(depth())) push();
    const mine = depth();
    own.current = mine;
    owned.add(mine);
    const onPop = (): void => {
      if (depth() < mine) closed();
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      owned.delete(mine);
      own.current = null;
      // After the panes that open in the same moment.
      if (depth() >= mine) queueMicrotask(settle);
    };
  }, [linked]);
  // Back first: the entry below may name what is open, which closing then takes out of it.
  return () => (own.current !== null && depth() === own.current ? window.history.back() : onClose());
};
