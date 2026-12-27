/** Whether a key went to a field that takes letters, where a single-key shortcut must not act. */
export const typingIn = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    ['TEXTAREA', 'SELECT'].includes(target.tagName) ||
    // A tick box takes no letter.
    (target instanceof HTMLInputElement && target.type !== 'checkbox'));

// A key with no modifier, outside fields and dialogs.
export const pressedAlone = (event: KeyboardEvent): boolean =>
  !typingIn(event.target) &&
  !event.altKey &&
  !event.ctrlKey &&
  !event.metaKey &&
  document.querySelector('[aria-modal="true"]') === null;
