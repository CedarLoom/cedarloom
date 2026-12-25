import type { SettingField } from '@cedarloom/core';
import { Code } from '@mantine/core';
import type { ReactNode } from 'react';
import { type OffOr, valueField } from './off-or-value.ts';
import { OffOrValue } from './off-or-value.tsx';
import type { SimpleDraft } from './setting-draft.ts';
import type { MapDraft } from './setting-map.ts';
import { MapControl } from './setting-map-control.tsx';
import type { RiskDraft } from './setting-risk.ts';
import { RiskControl } from './setting-risk-control.tsx';
import type { FieldsDraft, RowChange, TableDraft } from './setting-cells.ts';
import { FieldsControl } from './setting-fields-control.tsx';
import { TableControl } from './setting-table-control.tsx';
import { type Ending, SimpleControl } from './setting-simple-control.tsx';
import type { TokenDraft, TokenForms } from './token-source.ts';
import { TokenControl } from './token-source.tsx';

/**
 * The switch of a setting that is off or a value, with the draft of the value, and what changed it last: null as the scope has it. An
 * `inner` that holds no value yet is a switch turned on whose value is still to be entered.
 */
export interface OffOrDraft {
  kind: 'offOr';
  form: OffOr;
  on: boolean;
  inner: FieldDraft;
  by: 'switch' | 'value' | null;
}

/** Draft state held by one `Setting` row: the control's kind and what it holds. */
export type FieldDraft =
  | SimpleDraft
  | MapDraft
  | TableDraft
  | RiskDraft
  | FieldsDraft
  | OffOrDraft
  | { kind: 'token'; forms: TokenForms; source: TokenDraft; touched: boolean };

interface SettingControlProps {
  field: SettingField;
  draft: FieldDraft;
  disabled: boolean;
  onChange: (next: FieldDraft, change?: RowChange) => void;
  /** Where a text or number saves as its field is left. */
  ending?: Ending | undefined;
}

/** Dispatches a `SettingField` to the control matching its schema kind. */
export const SettingControl = ({ draft, ...control }: SettingControlProps): ReactNode => {
  if (draft.kind === 'map') return <MapControl draft={draft} {...control} />;
  if (draft.kind === 'table') return <TableControl draft={draft} {...control} />;
  if (draft.kind === 'risk') return <RiskControl draft={draft} {...control} />;
  if (draft.kind === 'fields') return <FieldsControl draft={draft} {...control} />;
  const { field, disabled, onChange } = control;
  if (draft.kind === 'offOr')
    return (
      <OffOrValue
        field={field}
        on={draft.on}
        disabled={disabled}
        flip={(on) => onChange({ ...draft, on, by: 'switch' })}
      >
        <SettingControl
          {...control}
          field={valueField(field, draft.form)}
          draft={draft.inner}
          onChange={(inner) => onChange({ ...draft, inner, by: 'value' })}
        />
      </OffOrValue>
    );
  if (draft.kind === 'token')
    return (
      <TokenControl
        label={<Code fz="inherit">{field.path.join('.')}</Code>}
        description={field.node.description}
        forms={draft.forms}
        draft={draft.source}
        disabled={disabled}
        edit={(source) => onChange({ ...draft, source, touched: true })}
      />
    );
  return <SimpleControl draft={draft} {...control} />;
};
