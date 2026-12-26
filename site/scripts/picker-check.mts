// The flow picker of the built site (pnpm run a11y, after pnpm run build), in Chrome: every shipped flow, risk level and autonomy level
// is on the page, no choice moves anything on it, a choice's link brings it back, the keyboard works, and without JavaScript the default
// flow stands there as a table with every level.
import assert from 'node:assert/strict';
import {readdirSync} from 'node:fs';
import type {Page} from 'puppeteer-core';
import {builtSite} from './built-site.mts';

const shipped = readdirSync(new URL('../../plugins/cedarloom/skills/workflow/assets/flows/', import.meta.url)).map((file) => file.replace(/\.(flow|chain)\.json$/, '')).sort();
const RISKS = ['low', 'medium', 'high', 'critical'];
const LEVELS = ['none', 'low', 'medium', 'high', 'full'];
const PICKER = '[data-flow-picker]', COMPARE = '[data-flow-compare]';

const site = await builtSite(3213);
const values = (page: Page, selector: string) => page.$$eval(selector, (all) => all.map((el) => (el as HTMLOptionElement | HTMLInputElement).value));
const chosen = (page: Page) => page.evaluate((picker) => [document.querySelector<HTMLSelectElement>(`${picker} select`)!.value, ...[...document.querySelectorAll<HTMLInputElement>(`${picker} input:checked`)].map((el) => el.value)], PICKER);
// The page's size and the place of all that is not inside the window that scrolls the steps.
const places = (page: Page) =>
  page.evaluate((blocks) => {
    const outside = [...document.querySelectorAll('.theme-doc-markdown h2, .theme-doc-markdown > div > p, .theme-doc-footer, footer'), ...document.querySelectorAll(blocks)];
    const {scrollWidth, scrollHeight, clientWidth} = document.documentElement;
    return {sideways: scrollWidth > clientWidth, all: JSON.stringify([scrollHeight, ...outside.map((el) => { const {top, left, width, height} = el.getBoundingClientRect(); return [top + scrollY, left, width, height].map(Math.round); })])};
  }, `:is(${PICKER}, ${COMPARE}) > *, :is(${PICKER}, ${COMPARE}) [role="group"] > *`);

try {
  await Promise.all(([[1280, 16], [375, 16], [375, 24]] as const).map(async ([width, font]) => {
    const where = `${width} px, font ${font} px`;
    const page = await site.browser.newPage();
    await page.setViewport({width, height: 800});
    await page.goto(site.url('who-acts'), {waitUntil: 'networkidle0'});
    await page.addStyleTag({content: `html { font-size: ${font}px !important; }`});
    assert.deepEqual((await values(page, `${PICKER} option`)).sort(), shipped, 'the picker does not offer each shipped flow');
    assert.deepEqual(await values(page, `${PICKER} input`), [...RISKS, ...LEVELS], 'the picker does not offer each level');
    const before = await places(page);
    assert.ok(!before.sideways, `${where}: the page scrolls sideways`);
    for (const flow of shipped) {
      await page.select(`${PICKER} select`, flow);
      await page.select(`${COMPARE} fieldset + fieldset select`, flow === 'full' ? 'triage' : 'full');
      for (const risk of RISKS) for (const level of LEVELS) {
        for (const [set, value] of [['first', risk], ['last', level]]) await page.$eval(`${PICKER} fieldset:${set}-of-type input[value="${value}"]`, (el) => (el as HTMLInputElement).click());
        assert.deepEqual(await chosen(page), [flow, risk, level]);
        assert.deepEqual(await places(page), before, `${where}: ${flow}, ${risk}, ${level} moves the page`);
      }
    }
    await page.close();
  }));

  const page = await site.browser.newPage();
  const steps = () => page.$eval(`${PICKER} ol[start]:not([inert] *)`, (el) => (el as HTMLElement).innerText);
  await page.goto(site.url('who-acts'), {waitUntil: 'networkidle0'});
  await page.select(`${PICKER} select`, 'implement-review');
  await page.focus(`${PICKER} input[value="critical"]`);
  await page.keyboard.press('Space');
  await page.focus(`${PICKER} input[value="none"]`);
  await page.keyboard.press('ArrowRight');
  const wanted = ['implement-review', 'critical', 'low'], text = await steps();
  assert.deepEqual(await chosen(page), wanted, 'the keyboard does not change the choice');
  await page.goto(await page.$eval(`${PICKER} a`, (a) => a.href), {waitUntil: 'networkidle0'});
  assert.deepEqual(await chosen(page), wanted, 'the link does not bring the choice back');
  assert.equal(await steps(), text);
  await page.select(`${COMPARE} fieldset + fieldset select`, 'shape');
  await page.goto(await page.$eval(`${COMPARE} p a`, (a) => a.href), {waitUntil: 'networkidle0'});
  assert.deepEqual([...(await chosen(page)), await page.$eval(`${COMPARE} fieldset + fieldset select`, (el) => (el as HTMLSelectElement).value)], [...wanted, 'shape'], 'the link does not bring the comparison back');
  await page.goto(site.url('who-acts?flow=no-flow&risk=none&autonomy=critical'), {waitUntil: 'networkidle0'});
  assert.deepEqual(await chosen(page), ['implement', 'medium', 'none'], 'an unknown value does not fall back');

  await page.setJavaScriptEnabled(false);
  await page.goto(site.url('who-acts'));
  const heads = await page.$$eval('noscript table thead tr:last-child th', (all) => all.map((th) => (th as HTMLElement).innerText));
  assert.deepEqual(heads, LEVELS, 'the table without JavaScript does not show each level');
  assert.match(await page.$eval('noscript table', (el) => (el as HTMLElement).innerText), /Merge\s+Human or Watcher[^]*?every risk\s+medium and up\s+high and up\s+critical\s+never/);
  assert.ok(!(await page.$eval(PICKER, (el) => el.checkVisibility())), 'the picker shows without JavaScript');
  console.log('Flow picker: every choice, its link, the keyboard and the page without JavaScript pass');
} finally {
  await site.close();
}
