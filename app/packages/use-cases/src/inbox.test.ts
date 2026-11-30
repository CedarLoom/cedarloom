import { Inbox } from '@cedarloom/core';
import { expect, it } from 'vitest';
import { inbox } from './inbox.ts';
import type { Exec } from './process-output.ts';

const LAYOUT = [
  'What: merge acme/widgets#12: ship the parser now',
  '',
  'Context: The parser passes its tests.',
  '',
  '| Option | Impact | Trade-off |',
  '|---|---|---|',
  '| (a) Merge now (Recommended) | The parser ships today | No second review |',
  '| (b) Review again | Ships tomorrow | One more day |',
  '| (c) Hold | Nothing changes | The parser waits |',
  '',
  'Recommended: (a) Merge now, because the tests pass',
].join('\n');
const FREE = 'Can the bot pause until Monday?\n\nNo table here.';
const LIST = (repository: string) =>
  `gh issue list -R ${repository} --label cl:needs-human --state open --limit 1000 --json number,title,url,body`;
// The recorded output of each list.
const RECORDED = new Map([
  [
    LIST('acme/widgets'),
    JSON.stringify([
      { number: 12, title: 'merge: parser', url: 'https://github.com/acme/widgets/issues/12', body: LAYOUT },
      { number: 14, title: 'pause the bot', url: 'https://github.com/acme/widgets/issues/14', body: FREE },
    ]),
  ],
  [
    LIST('acme/pipes'),
    JSON.stringify([
      {
        number: 3,
        title: 'escaped',
        url: 'u3',
        body: 'What: pick a join\n\n| (a) Use a \\| b (Recommended) | fast | none |\n| (b) Use a comma | slow | none |',
      },
      { number: 4, title: 'four cells', url: 'u4', body: 'What: pick one\n\n| (a) Merge | today | none | extra |' },
    ]),
  ],
]);

const recorded: Exec = (program, args) => {
  const stdout = RECORDED.get([program, ...args].join(' '));
  return stdout === undefined ? { status: 1, stdout: '', stderr: 'unrecorded' } : { status: 0, stdout, stderr: '' };
};

it('gives each open owner question in the approval layout with its options, any other body as text', () => {
  const answer = inbox({ exec: recorded, cwd: '.', repositories: ['acme/widgets'] });

  expect(Inbox.parse(answer.result)).toEqual({
    entries: [
      {
        kind: 'approval',
        repository: 'acme/widgets',
        number: 12,
        title: 'merge: parser',
        url: 'https://github.com/acme/widgets/issues/12',
        what: 'merge acme/widgets#12: ship the parser now',
        options: [
          {
            id: 'a',
            text: 'Merge now',
            impact: 'The parser ships today',
            tradeOff: 'No second review',
            recommended: true,
          },
          { id: 'b', text: 'Review again', impact: 'Ships tomorrow', tradeOff: 'One more day', recommended: false },
          { id: 'c', text: 'Hold', impact: 'Nothing changes', tradeOff: 'The parser waits', recommended: false },
        ],
      },
      {
        kind: 'text',
        repository: 'acme/widgets',
        number: 14,
        title: 'pause the bot',
        url: 'https://github.com/acme/widgets/issues/14',
        text: FREE,
      },
    ],
  });
});

it('keeps an escaped pipe inside its cell and reads a body with an option row of other than three cells as text', () => {
  const answer = inbox({ exec: recorded, cwd: '.', repositories: ['acme/pipes'] });

  expect(Inbox.parse(answer.result)).toEqual({
    entries: [
      {
        kind: 'approval',
        repository: 'acme/pipes',
        number: 3,
        title: 'escaped',
        url: 'u3',
        what: 'pick a join',
        options: [
          { id: 'a', text: 'Use a | b', impact: 'fast', tradeOff: 'none', recommended: true },
          { id: 'b', text: 'Use a comma', impact: 'slow', tradeOff: 'none', recommended: false },
        ],
      },
      {
        kind: 'text',
        repository: 'acme/pipes',
        number: 4,
        title: 'four cells',
        url: 'u4',
        text: 'What: pick one\n\n| (a) Merge | today | none | extra |',
      },
    ],
  });
});

it('refuses a repository that is not owner/repo before running gh', () => {
  expect(inbox({ exec: recorded, cwd: '.', repositories: ['--repo=x'] }).refusals).toEqual([
    { code: 'repository.invalid', params: { repository: '--repo=x' } },
  ]);
});
