import { expect, type Page } from '@playwright/test';

// Left and top on screen and on the page.
type Place = Record<'x' | 'y' | 'pageX' | 'pageY', number>;

// Where each control of the page stands, by its kind and name; names that more than one control has are left out.
const places = (page: Page, asked: string): Promise<[string, Place][]> =>
  page.evaluate((moves) => {
    const seen = new Map<string, Place | null>();
    for (const control of document.querySelectorAll(
      '.shell :is(a[href], button, input, select, textarea, h1, h2, h3)',
    )) {
      // The status line's Undo takes the place of its idle one.
      if (!control.checkVisibility() || control.closest('.status-line') !== null) continue;
      if (moves !== '' && control.closest(moves) !== null) continue;
      const name = control.getAttribute('aria-label') ?? control.textContent.trim();
      if (name === '') continue;
      const key = `${control.tagName} ${name}`;
      const { x, y } = control.getBoundingClientRect();
      // On screen and on the page: a scroll changes one, a sticky bar keeps the first.
      seen.set(key, seen.has(key) ? null : { x, y, pageX: x + window.scrollX, pageY: y + window.scrollY });
    }
    return [...seen].flatMap(([key, at]) => (at === null ? [] : [[key, at] as [string, Place]]));
  }, asked);

// Whether a place differs both on screen and on the page, by half a pixel or more: Firefox scrolls by fractions of one, and a place
// on the page then adds up to a hair more or less, which rounding could turn into a whole pixel.
const elsewhereFrom = (was: Place, at: Place): boolean => {
  const differs = (one: keyof Place): boolean => Math.abs(was[one] - at[one]) >= 0.5;
  return (differs('x') || differs('y')) && (differs('pageX') || differs('pageY'));
};

// The page has drawn what it held.
const drawn = (page: Page): Promise<unknown> =>
  page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

// The layout shifts Chromium records while `act` runs, but those of what `moves` selects.
const shiftsDuring = async (page: Page, act: () => Promise<void>, asked: string): Promise<unknown[]> => {
  const recording = await page.evaluateHandle(() => {
    const entries: PerformanceEntry[] = [];
    const observer = new PerformanceObserver((list) => entries.push(...list.getEntries()));
    observer.observe({ type: 'layout-shift' });
    return { observer, entries };
  });
  await act();
  return recording.evaluate(async ({ observer, entries }, moves) => {
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    const all = [...entries, ...observer.takeRecords()];
    observer.disconnect();
    return all.flatMap((entry) => {
      // TypeScript's DOM types hold no LayoutShift.
      const sources: { node: Node | null; previousRect: DOMRectReadOnly; currentRect: DOMRectReadOnly }[] = Reflect.get(
        entry,
        'sources',
      );
      // A switch's thumb sliding is the control answering, not the page moving; so are the status line's words, which
      // take a second line in their box of two while a change is sent. Chromium names no node for a pseudo-element, as
      // the dot Mantine draws in a thumb: its place in a switch's track tells.
      const allIn = (selector: string, tracks: DOMRect[] = []): boolean =>
        sources.length > 0 &&
        sources.every(({ node, previousRect: was, currentRect: at }) =>
          node === null
            ? [was, at].every((rect) =>
                tracks.some(
                  (track) =>
                    rect.left >= track.left &&
                    rect.right <= track.right &&
                    rect.top >= track.top &&
                    rect.bottom <= track.bottom,
                ),
              )
            : (node instanceof Element ? node : node.parentElement)?.closest(selector) instanceof Element,
        );
      const switches = [...document.querySelectorAll('.mantine-Switch-track')].map((track) =>
        track.getBoundingClientRect(),
      );
      if (allIn('.mantine-Switch-thumb, .status-line .sent', switches) || (moves !== '' && allIn(moves))) return [];
      // The places name a box whose node the page no longer holds.
      const moved = sources.map(({ node, previousRect, currentRect }) => ({
        element: node instanceof Element ? node.outerHTML.slice(0, 120) : node?.textContent,
        from: previousRect.toJSON() as unknown,
        to: currentRect.toJSON() as unknown,
      }));
      return [{ value: Reflect.get(entry, 'value') as unknown, moved }];
    });
  }, asked);
};

// Nothing on the page moves while `act` runs, after a click too: no control stands elsewhere afterwards, also one drawn
// anew, and Chromium records no layout shift. `asked` selects what `act` asks to move, as the rows it filters.
export const unmoved = async (page: Page, act: () => Promise<void>, asked = ''): Promise<void> => {
  // The page answers a resize just before in its next frame, and its font may still load, which are not of `act`.
  await drawn(page);
  await page.waitForFunction(() => document.fonts.status === 'loaded');
  await drawn(page);
  const before = new Map(await places(page, asked));
  const stayed = async (): Promise<void> => {
    const elsewhere = (await places(page, asked)).flatMap(([key, at]) => {
      const was = before.get(key);
      return was === undefined || !elsewhereFrom(was, at) ? [] : [JSON.stringify({ key, was, at })];
    });
    expect(elsewhere).toEqual([]);
  };
  if (page.context().browser()?.browserType().name() !== 'chromium') {
    await act();
    await stayed();
    return;
  }
  expect(await shiftsDuring(page, act, asked)).toEqual([]);
  await stayed();
};
