import { QuestionLetter, shellLine } from '@cedarloom/core';
import { Anchor, Button, Group, Stack, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { SentAnswer } from './action.tsx';
import type { Api } from './api.ts';
import { CopyLine } from './copy-line.tsx';
import { WithFindings } from './findings.tsx';
import { Listing } from './listing.tsx';
import { Load } from './load.tsx';
import { text } from './message.ts';
import { Scoped } from './repo-scope.tsx';
import { RowAction } from './row-action.tsx';
import { ownerStepFix } from './row-actions.ts';
import { ItemLink } from './starts.tsx';
import type { components } from './openapi.d.ts';
import { accepted, useRequest } from './request.ts';

const SCRIPT = 'cedarloom todo --script owner-steps.sh';

type Step = components['schemas']['OwnerSteps']['steps'][number];

/** Whether a press posted an answer: what cedarloom printed, not a refusal. */

/** One button per option of a question with a letter A to D, the recommended one filled; none without such an option. */
const OptionButtons = ({
  target,
  question,
  disabled,
  press,
}: {
  target: string;
  question: NonNullable<Step['question']>;
  disabled: boolean;
  press: (letter: QuestionLetter) => void;
}): ReactNode => {
  const options = question.options.flatMap(({ letter, ...option }) => {
    const read = QuestionLetter.safeParse(letter);
    return read.success ? [{ ...option, letter: read.data }] : [];
  });
  if (options.length === 0) return null;
  return (
    <Group gap="xs" wrap="wrap" role="group" aria-label={text('ui.steps.options', { target })}>
      {options.map(({ letter, label, recommended }) => (
        <Button
          key={letter}
          size="compact-xs"
          variant={recommended === true ? 'filled' : 'default'}
          disabled={disabled}
          onClick={() => press(letter)}
        >
          {text('ui.steps.option', { letter, label, recommended: recommended === true ? 'yes' : 'no' })}
        </Button>
      ))}
    </Group>
  );
};

// Posts a letter as the owner's answer to a question of `target`; `asked` is the question of the last press.
const useAnswerPost = (client: Api, target: string) => {
  const posting = useRequest(
    async ({ id, letter }: { id: string; letter: QuestionLetter }) =>
      accepted(await client.POST('/api/answer', { body: { target, letter, question: id } })).output,
  );
  return { posting, asked: posting.variables?.id };
};

/**
 * The options of a step's open question: a press posts that letter as the owner's answer to that question and reads the steps again, after a refusal too. What cedarloom said stays with the step,
 * and takes the focus, after the answered question leaves; a posted question takes no second press, a newer one of the
 * step takes one.
 */
const QuestionOptions = ({
  client,
  target,
  question,
}: {
  client: Api;
  target: string;
  question: Step['question'];
}): ReactNode => {
  const { posting, asked } = useAnswerPost(client, target);
  const queries = useQueryClient();
  const answer = posting.data !== undefined;
  const posted = answer && asked === question?.id;
  // A posted answer to an earlier question would read as the answer to the newer one; a refusal stays, as it says why.
  const earlier = answer && question !== undefined && asked !== question.id;
  const press = async (id: string, letter: QuestionLetter): Promise<void> => {
    await posting.send({ id, letter });
    await queries.invalidateQueries({ queryKey: ['todo'] });
  };
  if (question === undefined && asked === undefined) return null;
  return (
    <Stack gap={4} align="flex-start">
      {question !== undefined && (
        <OptionButtons
          target={target}
          question={question}
          disabled={posting.sending || posted}
          press={(letter) => void press(question.id, letter)}
        />
      )}
      {!earlier && <SentAnswer shown={posting.data} failed={posting.error} focus />}
    </Stack>
  );
};

/**
 * The steps of `cedarloom todo --json` in scope, a machine's always, each with its reason, the options of its open
 * question, and its command or page, then the script of them all.
 */
export const OwnerSteps = ({ client }: { client: Api }): ReactNode => (
  <Load queryKey={['todo']} request={() => client.GET('/api/todo')} reads="steps">
    {({ steps, findings }) => (
      <Scoped refs={steps.flatMap(({ target }) => (target === '' ? [] : [target]))}>
        {(keep) => (
          <WithFindings findings={findings}>
            <Listing
              columns={['target', 'reason', 'action']}
              rows={steps
                .filter(({ target }) => target === '' || keep(target))
                .map((step) => [
                  `${step.kind} ${step.target}`,
                  step.target === '' ? text('ui.steps.machine') : <ItemLink item={step.target} />,
                  step.reason,
                  <Group gap="xs" wrap="wrap" align="flex-start">
                    {step.target !== '' && (
                      <QuestionOptions client={client} target={step.target} question={step.question} />
                    )}
                    <RowAction client={client} fix={ownerStepFix(step)} />
                    {'page' in step ? (
                      <Anchor href={step.page}>{step.page}</Anchor>
                    ) : (
                      <CopyLine line={shellLine(step.command)} />
                    )}
                  </Group>,
                ])}
              empty={text('ui.steps.empty')}
            />
            <Text>{text('ui.steps.script')}</Text>
            <CopyLine line={SCRIPT} />
          </WithFindings>
        )}
      </Scoped>
    )}
  </Load>
);
