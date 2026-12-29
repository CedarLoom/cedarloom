// The forms of every kind of setting (settings-*.mts): what --schema prints and what a config is checked against (check.mts).
import { SELECT_SCHEMA } from './flow-select.mts';
import { accountForms } from './settings-accounts.mts';
import { actionForms } from './settings-actions.mts';
import { alertForms, type AlertSettings } from './settings-alerts.mts';
import { branchRuleForms } from './settings-branch-rules.mts';
import { flowForms, type FlowSettings } from './settings-flow.mts';
import { guardForms, type GuardSettings } from './settings-guard.mts';
import { chatForms, type ChatSettings } from './settings-chat.mts';
import { hookForms, type HookSettings } from './settings-hooks.mts';
import { mergeForms, type MergeSettings } from './settings-merge.mts';
import { modelForms } from './settings-models.mts';
import { monitorForms, type MonitorSettings } from './settings-monitor.mts';
import { providerForms, type ProviderSettings } from './settings-providers.mts';
import { roleForms, type RoleSettings } from './settings-roles.mts';
import { rulesForms } from './settings-rules.mts';
import { sessionForms, type SessionSettings } from './settings-session.mts';
import { WATCH_PARTS, watchForms, type WatchSettings } from './settings-watch.mts';
import { TRIGGER } from './triggers.mts';
import { IN_CODE, type Schema } from './values.mts';

type Defaults = AlertSettings & ChatSettings & FlowSettings & GuardSettings & HookSettings & MergeSettings & MonitorSettings & ProviderSettings & RoleSettings & SessionSettings & WatchSettings;
// The form of each top-level key, with the defaults of d and models.json's shipped value of each role.
export const settingForms = (d: Defaults, shipped: Record<string, unknown>): Record<string, Schema> => ({
  ...roleForms(d, shipped), ...guardForms(d), ...monitorForms(d), ...mergeForms(d), ...branchRuleForms(), ...flowForms(d), ...providerForms(d), ...alertForms(d), ...hookForms(d), ...chatForms(), ...accountForms(), ...rulesForms(), ...sessionForms(d), ...watchForms(d), ...modelForms(), ...actionForms(),
});

// No check reads a default, and the defaults come from a load, which checks: each is this one empty object here.
const NONE: Defaults = new Proxy({} as Defaults, { get: () => NONE });
let checked: Record<string, Schema> | undefined;
// Every form, for its titles alone, which no default changes.
export const namedForms = (): Record<string, Schema> => settingForms(NONE, {});
// Each form validators.mts holds a validator of: a top-level key's by its name, unless its kind's code checks all of it, and the parts
// that code checks one by one.
export const checkedForms = (): Record<string, Schema> => (checked ??= {
  ...Object.fromEntries(Object.entries(settingForms(NONE, {})).filter(([, form]) => !(IN_CODE in form))),
  ...WATCH_PARTS, 'flow.select': SELECT_SCHEMA, 'flow.triggers': TRIGGER,
});
