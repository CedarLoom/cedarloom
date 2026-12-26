import { expect, it } from 'vitest';
import { draftOf, entryOf, fieldErrors } from './guard-draft.ts';

const entry = {
  enabled: false,
  description: 'a change of the live servers',
  match: [{ command: 'terraform destroy' }, { option: '--force', path: 'infra/**' }],
  action: 'ask',
  reason: 'Ask me first.',
  examples: { refused: ['terraform destroy', { path: 'infra/main.tf' }], passes: ['terraform plan'] },
};

it('an own rule comes out of the form as it went in, switched off too, and a new one with each row still to fill in', () => {
  expect(entryOf(draftOf('custom-live', entry), entry)).toEqual(entry);
  expect(entryOf(draftOf('custom-', undefined), undefined)).toEqual({
    description: '',
    match: [{}],
    action: 'refuse',
    reason: '',
    examples: { refused: [''], passes: [''] },
  });
});

const said = (...lines: string[]) =>
  ['not written: the loader refuses the result:', ...lines.map((line) => `/home/me/cedarloom.json: ${line}`)].join(
    '\n',
  );

it('each error of the config loader stands at its field, and one that names none leaves all of them to the status line', () => {
  const at = 'guard.rules.custom-live';
  const errors = fieldErrors(
    'custom-live',
    said(
      `${at}.match[1]: must name a command, an option or a path`,
      `${at}.reason: must be one line of 1 to 500 characters`,
      `${at}.examples.refused[0]: the rule does not match the command "terraform plan", which it should refuse`,
      `${at}.examples.passes[2]: the rule matches the command "terraform destroy x", which should pass`,
      `${at}.examples.passes[3]: must be a command of 1 to 1000 characters, or {"path": "<file>"} for a write of a file`,
    ),
  );
  expect(Object.fromEntries(errors ?? [])).toEqual({
    'match[1].command': 'row',
    reason: 'reason',
    'refused[0]': 'missed',
    'passes[2]': 'caught',
    'passes[3]': 'example',
  });
  expect(
    fieldErrors('custom-live', said(`${at}: the id of an own rule is custom- with 1 to 57 lowercase letters`)),
  ).toEqual(new Map([['name', 'name']]));
  expect(
    fieldErrors(
      'custom-live',
      said(`${at}.reason: must be one line`, 'guard.rules.custom-other.reason: must be one line'),
    ),
  ).toBeNull();
});
