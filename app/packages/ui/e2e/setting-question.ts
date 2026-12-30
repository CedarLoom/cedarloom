import { expect, type Locator, type Page } from '@playwright/test';
import { accessibleInBoth, fits } from './fixtures.ts';

/** The question before a looser change of a setting, which floats at its row. */
export const question = (page: Page): Locator =>
  page.getByRole('main').getByRole('group', { name: 'Confirm the change', exact: true });

/** The question `asked` lies whole in the window between its bars, beside what it belongs to, and the page is no wider for it. */
export const questionFits = async (page: Page, asked: Locator): Promise<void> => {
  const { found, covers } = await asked.evaluate((box) => {
    const [own, row] = [box.getBoundingClientRect(), box.closest('.asked-at')?.getBoundingClientRect()];
    if (row === undefined) return { found: null, covers: true };
    const { x, y, width, height } = own;
    const points = [
      [x + 8, y + 8],
      [x + width - 8, y + height - 8],
    ];
    return {
      found: points.every(([left = 0, top = 0]) => box.contains(document.elementFromPoint(left, top))),
      covers: own.top < row.bottom && own.bottom > row.top,
    };
  });
  expect({ found, covers }).toEqual({ found: true, covers: false });
  await fits(page);
};

/** The whole page passes axe in both schemes: a bar that covers part of a control at a window's edge would count against its size. */
export const accessibleWhole = async (page: Page): Promise<void> => {
  const size = page.viewportSize();
  if (size === null) throw new Error('the page has no viewport');
  await page.setViewportSize({ ...size, height: await page.evaluate(() => document.body.scrollHeight) });
  // What stays scrolled would leave a control under the top bar, which axe counts as too small.
  await page.evaluate(() => window.scrollTo(0, 0));
  await accessibleInBoth(page);
  await page.setViewportSize(size);
};
