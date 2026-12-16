import { shellLine } from '@cedarloom/core';
import { Anchor, Group, Text } from '@mantine/core';
import type { ReactNode } from 'react';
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

const SCRIPT = 'cedarloom todo --script owner-steps.sh';

/** The steps of `cedarloom todo --json` in scope, a machine's always, each with its reason and its command or page, then the script of them all. */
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
