import { browserChoice } from './browser-choice.ts';

// Whether the keys of one character act, a preference of this browser, as the theme is.
const choice = browserChoice('cedarloom.keys', ['on', 'off']);

/** Whether the keys of one character act; they do until switched off. */
export const singleKeys = (): boolean => choice.read() === 'on';

export const setSingleKeys = (on: boolean): void => choice.choose(on ? 'on' : 'off');

export const useSingleKeys = (): boolean => choice.use() === 'on';
