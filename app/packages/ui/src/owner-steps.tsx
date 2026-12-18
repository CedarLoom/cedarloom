import { shellLine } from '@cedarloom/core';
import { Anchor, Button, Group, Stack, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { SentAnswer, useSent } from './action.tsx';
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

const SCRIPT = 'cedarloom todo --script owner-steps.sh';

type Step = components['schemas']['OwnerSteps']['steps'][number];
type Letter = NonNullable<Step['question']>['options'][number]['letter'];

/**
 * The options of a step's open question, the recommended one filled: a press posts that letter as the owner's answer to
 * that question and reads the steps again. What cedarloom said stays with the step, and takes the focus, after the
 * answered question leaves; a posted question takes no second press, a newer one of the step takes one.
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
  const { sent, send } = useSent();
  const [asked, setAsked] = useState<string | null>(null);
  const queries = useQueryClient();
  const posted = asked === question?.id && sent !== null && sent !== 'sending' && 'shown' in sent;
  const press = async (id: string, letter: Letter): Promise<void> => {
    setAsked(id);
    const answered = await send(
      () => client.POST('/api/answer', { body: { target, letter, question: id } }),
      ({ output }) => output,
    );
    if (answered) await queries.invalidateQueries({ queryKey: ['todo'] });
  };
  if (question === undefined && sent === null) return null;
  return (
    <Stack gap={4} align="flex-start">
      {question !== undefined && (
        <Group gap="xs" wrap="wrap" role="group" aria-label={text('ui.steps.options', { target })}>
          {question.options.map(({ letter, label, recommended }) => (
            <Button
              key={letter}
              size="compact-xs"
              variant={recommended === true ? 'filled' : 'default'}
              disabled={sent === 'sending' || posted}
              onClick={() => void press(question.id, letter)}
            >
              {text('ui.steps.option', { letter, label, recommended: recommended === true ? 'yes' : 'no' })}
            </Button>
          ))}
        </Group>
      )}
      <SentAnswer sent={sent} focus />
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
