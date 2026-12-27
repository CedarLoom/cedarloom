import { type OwnerAnswer, QuestionLetter, shellLine, TITLE_LENGTH } from '@cedarloom/core';
import { useLinks } from './github-page.ts';
import { Anchor, Button, Group, Stack } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { CopyLine } from './copy-line.tsx';
import { Listing } from './listing.tsx';
import { text } from './message.ts';
import { RowAction } from './row-action.tsx';
import { ownerStepFix } from './row-actions.ts';
import { ItemLink } from './starts.tsx';
import type { components } from './openapi.d.ts';

/** A step only the owner can take, as `cedarloom todo` lists it. */
export type Step = components['schemas']['OwnerSteps']['steps'][number];
type Question = NonNullable<Step['question']>;

/** The options of a question the app can answer: those with a letter A to D. */
export const optionsOf = (
  question: Question | undefined,
): (Question['options'][number] & { letter: QuestionLetter })[] =>
  (question?.options ?? []).flatMap(({ letter, ...option }) => {
    const read = QuestionLetter.safeParse(letter);
    return read.success ? [{ ...option, letter: read.data }] : [];
  });

/** `letter` as the owner's answer to the question `question` of `target`, under the title they saw. */
export const questionAnswer = (
  target: string,
  question: string,
  letter: QuestionLetter,
  title: string,
): OwnerAnswer => ({ kind: 'question', target, question, letter, title: title.slice(0, TITLE_LENGTH) });

/** One button per option of the question of `target`, the recommended one filled. */
export const QuestionOptions = ({
  target,
  question,
  disabled,
  press,
}: {
  target: string;
  question: Question;
  disabled: boolean;
  press: (letter: QuestionLetter) => void;
}): ReactNode => (
  <Stack gap="xs" role="group" aria-label={text('ui.steps.options', { target })}>
    {optionsOf(question).map(({ letter, label, recommended }) => (
      <Button
        key={letter}
        className="inbox-option"
        size="xs"
        justify="flex-start"
        variant={recommended === true ? 'filled' : 'default'}
        disabled={disabled}
        onClick={() => press(letter)}
      >
        {text('ui.steps.option', { letter, label, recommended: recommended === true ? 'yes' : 'no' })}
      </Button>
    ))}
  </Stack>
);

// The way to the Inbox, where a question is answered.
const AnswerLink = ({ repo }: { repo: string }): ReactNode => (
  <Button
    size="compact-xs"
    variant="default"
    renderRoot={(props) => <Link to="/inbox" search={{ group: 'questions', repo }} {...props} />}
  >
    {text('ui.steps.answer')}
  </Button>
);

/** The steps of the project `repo` only the owner can take, each with its reason and its command or page; a question leads to the Inbox. */
export const StepList = ({ client, repo, steps }: { client: Api; repo: string; steps: readonly Step[] }): ReactNode => {
  const links = useLinks();
  return (
    <Listing
      columns={['target', 'reason', 'action']}
      rows={steps.map((step) => [
        `${step.kind} ${step.target}`,
        <ItemLink key="target" item={step.target} kind={step.kind === 'merge' ? 'pullRequest' : 'item'} />,
        step.reason,
        <Group key="action" gap="xs" wrap="wrap" align="flex-start">
          {optionsOf(step.question).length > 0 && <AnswerLink repo={repo} />}
          <RowAction client={client} fix={ownerStepFix(step, links)} />
          {'page' in step ? <Anchor href={step.page}>{step.page}</Anchor> : <CopyLine line={shellLine(step.command)} />}
        </Group>,
      ])}
      empty={text('ui.steps.empty')}
    />
  );
};
