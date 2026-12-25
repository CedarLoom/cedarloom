import './setting-cells.css';
import type { ChoiceRisk } from '@cedarloom/core';
import { NativeSelect, Stack } from '@mantine/core';
import { type ReactNode, use } from 'react';
import { CloneContext } from './config-clone.ts';
import { useOptionalClient } from './client-context.ts';
import { FailedAnswer } from './load.tsx';
import { text } from './message.ts';
import type { RiskDraft } from './setting-risk.ts';
import type { RowsProps } from './setting-cells-control.tsx';
import { FieldHeading } from './setting-simple-control.tsx';
import { useFlows } from './use-flows.ts';

/** A setting that names a flow per risk level: a picker of the flows for each. */
export const RiskControl = ({ field, draft, disabled, onChange }: RowsProps<RiskDraft>): ReactNode => {
  const { list, flows, chains } = useFlows({ client: useOptionalClient(), clone: use(CloneContext) });
  const { levels, flows: picked } = draft;
  // A picked flow stays a choice where the list cannot be read or lacks it.
  const ids = new Set([...flows, ...chains].map(({ id }) => id).concat(Object.values(picked)));
  const data = [
    { value: '', label: text('ui.settings.none') },
    ...[...ids].toSorted().map((id) => ({ value: id, label: id })),
  ];
  const pick = (risk: ChoiceRisk, flow: string) => onChange({ ...draft, flows: { ...picked, [risk]: flow } });
  return (
    <Stack gap={6}>
      <FieldHeading
        keyName={field.path.join('.')}
        description={field.node.description}
        headed={field.headedBy !== undefined}
      />
      <div className="setting-cells">
        {levels.map((risk) => (
          <NativeSelect
            key={risk}
            label={text('ui.agents.risk', { risk })}
            disabled={disabled}
            data={data}
            value={picked[risk] ?? ''}
            onChange={(event) => pick(risk, event.currentTarget.value)}
          />
        ))}
      </div>
      <FailedAnswer {...list} />
    </Stack>
  );
};
