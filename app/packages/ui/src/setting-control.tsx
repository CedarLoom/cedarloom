import { autonomyLevels, type JsonValue, type SettingField, WorkMode } from '@cedarloom/core';
import { NativeSelect, Stack } from '@mantine/core';
import type { ReactNode } from 'react';
import { isNumber, type OffOr, valueField } from './off-or-value.ts';
import { OffOrNumber, OffOrValue } from './off-or-value.tsx';
import { type SimpleDraft, simpleDraft, simpleValue } from './setting-draft.ts';
import { isPlans, plansText } from './back-link.tsx';
import { isLevel, LevelSlider } from './level-slider.tsx';
import { text } from './message.ts';
import type { MapDraft } from './setting-map.ts';
import { MapControl } from './setting-map-control.tsx';
import type { RiskDraft } from './setting-risk.ts';
import { RiskControl } from './setting-risk-control.tsx';
import type { FieldsDraft, RowChange, TableDraft } from './setting-cells.ts';
import { RowInputs, type RowsProps } from './setting-cells-control.tsx';
import { TableControl } from './setting-table-control.tsx';
import { type Ending, type Entered, FieldHeading, naming, SimpleControl } from './setting-simple-control.tsx';
import type { TokenDraft, TokenForms } from './token-source.ts';
import { ModeSlider } from './work-mode.tsx';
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
  /** The user's own levels of autonomy, and the value that is asked about, for a setting that is a level. */
  levels?: JsonValue | undefined;
  asked?: JsonValue | undefined;
}

// The level of autonomy of an owners or repos entry or a cedarloom.json, which takes no level of one's own.
const LevelControl = ({
  field: { node },
  headedBy,
  draft,
  levels = {},
  asked,
  disabled,
  onChange,
}: Pick<SettingControlProps, 'field' | 'levels' | 'asked' | 'disabled'> & {
  headedBy: string;
  draft: SimpleDraft;
  onChange: (next: SimpleDraft) => void;
}): ReactNode => {
  const value = simpleValue(node, draft);
  return (
    <LevelSlider
      headedBy={headedBy}
      levels={autonomyLevels({ autonomy: { levels } }).filter((level) => node.enum?.includes(level) ?? true)}
      value={typeof value === 'string' ? value : null}
      asked={typeof asked === 'string' ? asked : null}
      disabled={disabled}
      pick={(level) => level !== value && onChange(simpleDraft(node, level))}
    />
  );
};

const modeIn = (value: JsonValue | undefined): WorkMode | null => WorkMode.safeParse(value).data ?? null;

// The work mode of an owners or repos entry.
const ModeControl = ({
  field: { node },
  headedBy,
  draft,
  asked,
  disabled,
  onChange,
}: Pick<SettingControlProps, 'field' | 'asked' | 'disabled'> & {
  headedBy: string;
  draft: SimpleDraft;
  onChange: (next: SimpleDraft) => void;
}): ReactNode => {
  const value = simpleValue(node, draft);
  return (
    <ModeSlider
      byHand
      headedBy={headedBy}
      mode={modeIn(value)}
      asked={modeIn(asked)}
      disabled={disabled}
      pick={(mode) => mode !== value && onChange(simpleDraft(node, mode))}
    />
  );
};

// The classes as the choice lists them, from never asking to always.
const PLANS = ['never', 'critical', 'high', 'medium', 'low'];

// The class from which a ticket's text waits for the owner's yes; not set in an entry that takes what applies above it.
const PlansControl = ({
  field,
  draft,
  disabled,
  onChange,
}: Pick<SettingControlProps, 'field' | 'disabled'> & {
  draft: SimpleDraft;
  onChange: (next: SimpleDraft) => void;
}): ReactNode => {
  const held = simpleValue(field.node, draft) ?? field.resolved ?? field.node.default;
  return (
    <NativeSelect
      {...naming(field)}
      description={field.node.description}
      disabled={disabled}
      data={[
        ...(held === undefined ? [{ value: '', label: text('ui.settings.none') }] : []),
        ...PLANS.map((from) => ({ value: from, label: plansText(from) })),
      ]}
      value={typeof held === 'string' ? held : ''}
      onChange={(event) => onChange(simpleDraft(field.node, event.currentTarget.value))}
    />
  );
};

// The path of a row of an entry is the key alone.
const isWorkMode = ({ path, node }: Pick<SettingField, 'path' | 'node'>): boolean =>
  path.at(-1) === 'workMode' && node.enum?.every((mode) => modeIn(mode) !== null) === true;

// The switch or choice of a setting that is off or a value, around the control of its value.
const OffOrControl = ({
  draft,
  ...control
}: Omit<SettingControlProps, 'draft' | 'levels' | 'asked'> & { draft: OffOrDraft }): ReactNode => {
  const { field, disabled, onChange } = control;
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
};

// The control of one value: a level of autonomy and a work mode under a row's heading are sliders, the rest one input.
const OneControl = ({
  draft,
  levels,
  asked,
  ...control
}: Omit<SettingControlProps, 'draft'> & { draft: SimpleDraft }): ReactNode => {
  const { field, disabled, onChange } = control;
  const { headedBy } = field;
  if (headedBy !== undefined && isLevel(field))
    return <LevelControl {...{ field, draft, levels, asked, disabled, onChange, headedBy }} />;
  if (headedBy !== undefined && isWorkMode(field))
    return <ModeControl {...{ field, draft, asked, disabled, onChange, headedBy }} />;
  if (isPlans(field.path.join('.'))) return <PlansControl {...{ field, draft, disabled, onChange }} />;
  return <SimpleControl draft={draft} {...control} />;
};

// A setting of several fixed fields: an input for each.
const FieldsControl = ({ field, draft, disabled, onChange }: RowsProps<FieldsDraft>): ReactNode => (
  <Stack gap="xs">
    <FieldHeading
      keyName={field.path.join('.')}
      description={field.node.description}
      headed={field.headedBy !== undefined}
    />
    <RowInputs shape={draft.shape} row={draft.row} disabled={disabled} edit={(row) => onChange({ ...draft, row })} />
  </Stack>
);

/** Dispatches a `SettingField` to the control matching its schema kind. */
export const SettingControl = ({ draft, levels, asked, ...control }: SettingControlProps): ReactNode => {
  if (draft.kind === 'map') return <MapControl draft={draft} {...control} />;
  if (draft.kind === 'table') return <TableControl draft={draft} {...control} />;
  if (draft.kind === 'risk') return <RiskControl draft={draft} {...control} />;
  if (draft.kind === 'fields') return <FieldsControl draft={draft} {...control} />;
  const { field, disabled, onChange } = control;
  if (draft.kind === 'offOr') return <OffOrControl draft={draft} {...control} />;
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
  return <OneControl {...{ draft, levels, asked }} {...control} />;
};
