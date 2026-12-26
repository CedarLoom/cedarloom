// The screenshot zoom of the built site (pnpm run a11y, after pnpm run build): in Chrome, light and dark mode, a screenshot
// opens full size in a modal dialog on a click, Enter and Space, keeps its alt text and the page does not move; focus stays in
// the dialog; Escape, the Close button and a click outside close it, and focus returns to the screenshot.
import assert from 'node:assert/strict';
import type {ElementHandle, Page} from 'puppeteer-core';
import {builtSite} from './built-site.mts';

const site = await builtSite(3212);
const url = (theme: string) => site.url(`app/web-ui?docusaurus-theme=${theme}`);

/** The first screenshot the theme shows: the other version of it is display: none. */
const visibleShot = (page: Page) =>
  page.evaluateHandle(() => [...document.querySelectorAll<HTMLImageElement>('.theme-doc-markdown img')].find((img) => img.offsetParent));
const state = (page: Page) =>
  page.evaluate(() => {
    const {top, left} = document.querySelector('.theme-doc-markdown h1')!.getBoundingClientRect();
    return {
      // In a modal dialog Tab wraps through the browser's own UI, where the page's focus is the body.
      inDialog: !!document.activeElement?.closest('dialog'),
      onBody: document.activeElement === document.body,
      onShot: document.activeElement?.tagName === 'IMG',
      place: [top, left, scrollY],
    };
  });

try {
  for (const theme of ['light', 'dark']) {
    const page = await site.browser.newPage();
    await page.goto(url(theme), {waitUntil: 'networkidle0'});
    const img = (await visibleShot(page)).asElement() as ElementHandle<HTMLImageElement> | null;
    assert.ok(img, `${theme}: no screenshot is shown`);
    const {alt, src, role} = await img.evaluate((el) => ({alt: el.alt, src: el.src, role: `${el.getAttribute('role')} ${el.tabIndex} ${el.getAttribute('aria-haspopup')}`}));
    assert.ok(alt, `${theme}: the screenshot has no alt text`);
    assert.equal(role, 'button 0 dialog', `${theme}: the screenshot is not a keyboard button`);
    await img.evaluate((el) => el.scrollIntoView({block: 'center'}));
    const dialogs = await page.$$eval('dialog', (all) => all.length);

    for (const open of ['Enter', 'Space', 'click']) {
      for (const close of ['Escape', 'Close', 'outside']) {
        const where = `${theme}, open by ${open}, close by ${close}`;
        const before = await state(page);
        if (open !== 'click') {
          await img.focus();
          await page.keyboard.press(open === 'Enter' ? 'Enter' : 'Space');
        } else await img.click();
        await page.waitForSelector('dialog[open]');
        await page.waitForFunction(() => (document.querySelector('dialog[open] img') as HTMLImageElement | null)?.complete);
        const dialog = await page.$eval('dialog[open]', (d) => {
          const full = d.querySelector('img')!;
          return {label: d.getAttribute('aria-label'), alt: full.alt, src: full.src, width: full.naturalWidth, modal: d.matches(':modal')};
        });
        assert.ok(dialog.label, `${where}: the dialog has no name`);
        assert.deepEqual({alt: dialog.alt, src: dialog.src, width: dialog.width >= 1000, modal: dialog.modal}, {alt, src, width: true, modal: true}, `${where}: the dialog`);
        assert.ok((await state(page)).inDialog, `${where}: focus is not in the dialog`);
        assert.deepEqual((await state(page)).place, before.place, `${where}: the page moved`);
        for (let tab = 0; tab < 4; tab++) {
          await page.keyboard.press('Tab');
          const {inDialog, onBody} = await state(page);
          assert.ok(inDialog || onBody, `${where}: focus left the dialog`);
        }
        if (close === 'Escape') await page.keyboard.press('Escape');
        else if (close === 'Close') await page.click('dialog[open] button');
        else await page.mouse.click(5, 5);
        // The dialog leaves the page when React handles its close event, which comes after [open] goes.
        await page.waitForFunction((count) => document.querySelectorAll('dialog').length === count, {}, dialogs);
        const after = await state(page);
        assert.ok(after.onShot, `${where}: focus did not return to the screenshot`);
        assert.deepEqual(after.place, before.place, `${where}: the page moved on close`);
      }
    }
    // The badges of the README page link elsewhere: they are no screenshots.
    await page.goto(url(theme).replace('app/web-ui', 'reference'), {waitUntil: 'networkidle0'});
    assert.equal(await page.$$eval('.theme-doc-markdown img[role="button"]', (all) => all.length), 0, `${theme}: an image that is no screenshot zooms`);
    await page.close();
  }
  console.log('Screenshot zoom: light and dark pass');
} finally {
  await site.close();
}
