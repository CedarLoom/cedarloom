import { expect, it } from 'vitest';
import { linksOf } from './github-page.ts';
import { asksOf } from './inbox-asks.ts';
import type { InboxRow } from './inbox-rows.ts';
import { ownerStepFix } from './row-actions.ts';

const step = {
  kind: 'owner-issue',
  target: 'acme/docs#9',
  reason: 'labelled needs-decision',
  page: 'https://github.com/acme/docs/issues/9',
  question: { id: 'IC_1', text: 'Which week start?', options: [] },
};

it('counts a question without lettered options as a question and links to where it is answered', () => {
  const row: InboxRow = {
    group: 'owner-issue',
    repo: 'acme/docs',
    row: null,
    number: 1,
    time: null,
    item: { code: 'attention.owner-step', severity: 'warning', params: { step: 'owner-issue acme/docs#9' } },
  };
  expect(asksOf([], [row], { steps: [step], overview: null }).map(({ kind }) => kind)).toEqual(['question']);
  expect(ownerStepFix(step, linksOf({}))).toEqual({
    kind: 'owner',
    url: 'https://github.com/acme/docs/issues/9',
    label: 'answer',
  });
});
