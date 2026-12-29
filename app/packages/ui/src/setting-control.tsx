import type { SettingField } from '@cedarloom/core';
import type { ReactNode } from 'react';
import { isNumber, type OffOr, valueField } from './off-or-value.ts';
import { OffOrNumber, OffOrValue } from './off-or-value.tsx';
import type { SimpleDraft } from './setting-draft.ts';
import type { MapDraft } from './setting-map.ts';
import { MapControl } from './setting-map-control.tsx';
import type { RiskDraft } from './setting-risk.ts';
import { RiskControl } from './setting-risk-control.tsx';
import type { FieldsDraft, RowChange, TableDraft } from './setting-cells.ts';
import { FieldsControl } from './setting-fields-control.tsx';
import { TableControl } from './setting-table-control.tsx';
import { type Ending, type Entered, naming, SimpleControl } from './setting-simple-control.tsx';
import type { TokenDraft, TokenForms } from './token-source.ts';
import { TokenControl } from './token-source.tsx';

/**
 * The switch of a setting that is off or a value, with the draft of the value, and what changed it last: null as the scope has it. An
 * `inner` that holds no value yet is a switch turned on whose value is still to be entered.
 */
export interface OffOrDraft {
  kind: 'offOr';
  form: OffOr;
  /** Null where neither the scope nor a default says so. */
  on: boolean | null;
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
  field: SettingField & Pick<Entered, 'headedBy' | 'command'>;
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
  if (draft.kind === 'offOr') {
    const { form, on, inner } = draft;
    const shared = { field, on, disabled, flip: (next: boolean) => onChange({ ...draft, on: next, by: 'switch' }) };
    const edit = (next: FieldDraft): void => onChange({ ...draft, inner: next, by: 'value' });
    const value = valueField(field, form);
    if (!isNumber(form))
      return (
        <OffOrValue {...shared}>
          <SettingControl {...control} field={value} draft={inner} onChange={edit} />
        </OffOrValue>
      );
    // The unit stands beside the input, not above it.
    const { description: _, ...node } = value.node;
    return (
      <OffOrNumber {...shared} form={form}>
        <SettingControl
          {...control}
          field={{ ...value, node }}
          draft={inner}
          disabled={disabled || on !== true}
          onChange={edit}
        />
      </OffOrNumber>
    );
  }
  if (draft.kind === 'token')
    return (
      <TokenControl
        naming={naming(field)}
        description={field.node.description}
        forms={draft.forms}
        draft={draft.source}
        disabled={disabled}
        edit={(source) => onChange({ ...draft, source, touched: true })}
      />
    );
  return <SimpleControl draft={draft} {...control} />;
};
