import type { Page } from '@playwright/test';
import { type Answers, fits, type Reply } from './fixtures.ts';

const RUN = '7c1d2e3f-4a5b-4c6d-8e7f-0a1b2c3d4e5f';
/** The commit the question of a tried pull request shows. */
export const TRIED_COMMIT = 'c'.repeat(40);
export const TRIED_ADDRESS = 'http://localhost:4100';

const question = (target: string) => ({
  ask: `Run these commands on ${target}?`,
  target,
  title: 'Show the size of each file',
  author: 'sam',
  commit: TRIED_COMMIT,
  commands: [
    ['pnpm', 'install'],
    ['pnpm', 'dev', '--port', '{port}'],
  ],
});

/** The answers of the app to a try of the pull request `target`: `cedarloom try` as a run that asks, answers at its address and stops. */
export const triedPull = (target: string): Answers => {
  const asks = { run: RUN, lines: [question(target)] as object[], asking: true, ended: false };
  let state: object = asks;
  const now = (): Reply => [200, state];
  const to = (next: object) => (): Reply => {
    state = { ...asks, asking: false, ...next };
    return now();
  };
  const lines = [question(target), { progress: `it answers at ${TRIED_ADDRESS}`, url: TRIED_ADDRESS }];
  return {
    'POST /api/pulls/try': () => {
      state = asks;
      return now();
    },
    [`GET /api/extension-runs/${RUN}`]: now,
    [`POST /api/extension-runs/${RUN}/reply`]: to({ lines }),
    [`POST /api/extension-runs/${RUN}/stop`]: to({ lines, ended: true, output: `{"done":"${target} ended"}` }),
  };
};
/** The requests of a try that was started and stopped, as `postsOf` lists them. */
export const triedPosts = (target: string): unknown[] => [
  ['/api/pulls/try', { ref: target }],
  [`/api/extension-runs/${RUN}/reply`, { value: TRIED_COMMIT, ask: 0 }],
  [`/api/extension-runs/${RUN}/stop`, null],
];

/** The page with its open column fits the smallest phone, without the reload of `fitsEverywhere`, which would end the try. */
export const fitsNarrow = async (page: Page): Promise<void> => {
  const before = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 900 });
  await fits(page);
  if (before !== null) await page.setViewportSize(before);
};
