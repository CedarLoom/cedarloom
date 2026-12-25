import type { SettingField } from '@cedarloom/core';
import type { ReactNode } from 'react';
import type { SimpleDraft } from './setting-draft.ts';
import type { MapDraft } from './setting-map.ts';
import { MapControl } from './setting-map-control.tsx';
import type { RiskDraft } from './setting-risk.ts';
import { RiskControl } from './setting-risk-control.tsx';
import type { RowChange, TableDraft } from './setting-cells.ts';
import { TableControl } from './setting-table-control.tsx';
import { type Ending, SimpleControl } from './setting-simple-control.tsx';

/** Draft state held by one `Setting` row: the control's kind and what it holds. */
export type FieldDraft = SimpleDraft | MapDraft | TableDraft | RiskDraft;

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
  return <SimpleControl draft={draft} {...control} />;
};
