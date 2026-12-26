import { type GuardList, type JsonValue, Refusal, type SettingsRead } from '@cedarloom/core';
import { useQueryClient } from '@tanstack/react-query';
import { use } from 'react';
import type { Api } from './api.ts';
import { CloneContext, useConfigClone } from './config-clone.ts';
import type { Feedback } from './feedback-line.tsx';
import { type FieldErrors, fieldErrors } from './guard-draft.ts';
import { dataOf, refusalText, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { useRequest } from './request.ts';
import { sendSetting } from './settings-form.tsx';
import { valueAt } from './setting-rows.ts';

export type Rule = GuardList['rules'][number];

/** What the page did to a rule, as it says it. */
type Change = 'on' | 'off' | 'reset' | 'action' | 'reason' | 'added' | 'rule' | 'deleted';

/** A change of one rule at the user config's top level, its value null to take it out. */
export type RuleChange = {
  id: string;
  /** The one field to change; none for the whole entry. */
  field?: 'enabled' | 'action' | 'reason';
  value: JsonValue;
  change: Change;
  /** Called once the change is saved, before the rules are read again. */
  made?: () => void;
};

/** The settings, whose user config holds the entries of the rules. */
export const useRuleSettings = (client: Api) => {
  const { key, query } = useConfigClone('settings');
  const settings = useAnswer(key, () => client.GET('/api/settings', { params: { query } }));
  return { settings, read: dataOf(settings.answered) };
};

/** What the user config's top level holds for the rule `id`. */
export const entryAt = (read: SettingsRead, id: string): JsonValue | undefined =>
  valueAt(read.values.user, ['guard', 'rules', id]);

/** Sends a change of a rule, then reads the rules and the test's answer again; its data holds what refused it, null once made. */
export const useRuleWrite = (client: Api) => {
  const queries = useQueryClient();
  const clone = use(CloneContext);
  return useRequest(async ({ id, field, value, made }: RuleChange) => {
    const path = ['guard', 'rules', id, ...(field === undefined ? [] : [field])];
    let saved = false;
    try {
      const refused = await sendSetting(client, queries, { path, value, scope: 'user' }, clone);
      saved = refused === null;
      if (saved) made?.();
      return { refused };
    } finally {
      // A write that failed, or whose answer never came, may still have changed the file.
      const stale = ['guard', 'guard-test', ...(saved ? [] : ['settings'])];
      await Promise.all(stale.map((key) => queries.invalidateQueries({ queryKey: [key] })));
    }
  });
};
export type RuleWrite = ReturnType<typeof useRuleWrite>;

/** What the last change was refused for, by the field it belongs to; null where its status line has to say it. */
export const errorsOf = ({ data, variables }: RuleWrite): FieldErrors | null => {
  const refusal = Refusal.safeParse(data?.refused);
  if (variables === undefined || !refusal.success) return null;
  const { code, params } = refusal.data;
  // The server refuses a name no setting can have.
  if (code === 'setting.unknown' && variables.change === 'added') return new Map([['name', 'name']]);
  return code === 'config.refused' ? fieldErrors(variables.id, String(params['reason'])) : null;
};

/** What the last change came to. */
export const feedbackOf = (write: RuleWrite): Feedback => {
  const { sending, error, data, variables } = write;
  if (sending) return { tone: 'info', message: text('ui.guards.saving') };
  if (error !== null) return { tone: 'bad', message: error };
  if (data === undefined || variables === undefined) return null;
  if (data.refused === null) return { tone: 'ok', message: text('ui.guards.saved', { change: variables.change }) };
  return {
    tone: 'bad',
    message: errorsOf(write) === null ? refusalText(data.refused) : text('ui.guards.unsaved'),
  };
};

/** The change of one field of a rule the user config holds `entry` for: a new entry is written whole, and one goes with its last field. */
export const fieldChange = (
  entry: JsonValue | undefined,
  field: NonNullable<RuleChange['field']>,
  value: JsonValue,
): Pick<RuleChange, 'field' | 'value'> => {
  if (entry === undefined) return { value: { [field]: value } };
  const isLast = Object.keys(entry ?? {}).every((key) => key === field);
  return value === null && isLast ? { value } : { field, value };
};

/** The change that switches a rule on again: an action that lets its calls pass goes too, and the entry with it where nothing else is left. */
export const switchedOn = (entry: JsonValue | undefined): Pick<RuleChange, 'field' | 'value'> => {
  if (valueAt(entry, ['action']) !== 'allow') return fieldChange(entry, 'enabled', true);
  const left = Object.entries(entry ?? {}).filter(([key]) => key !== 'enabled' && key !== 'action');
  return { value: left.length === 0 ? null : Object.fromEntries(left) };
};
