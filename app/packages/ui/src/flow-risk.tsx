import { type Gates, gatesByRisk } from '@cedarloom/core';
import { Box } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { Choice } from './choice.tsx';
import { cloneQuery, configKey } from './config-clone.ts';
import type { FlowTemplate } from './flow-draft.ts';
import { type Gate, RISK_LEVELS, type RiskLevel, skippedAt } from './flow-skips.ts';
import { dataOf, Failed, useAnswer, useFailureOf } from './load.tsx';
import { text } from './message.ts';
import { effectiveAt } from './setting-rows.ts';

const NONE: ReadonlySet<string> = new Set();
const KEYS = ['review', 'spec', 'securityReview', 'fixRounds', 'criticalFixRounds'] as const;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** The picked risk level and the steps a run of it skips, none while no level is picked or its gates are unread. */
export const useRiskSkips = (client: Api, clone: string | undefined, template: FlowTemplate) => {
  const [risk, setRisk] = useState<RiskLevel | ''>('');
  const { answered } = useAnswer(
    configKey('settings', clone),
    risk === '' ? null : () => client.GET('/api/settings', { params: { query: cloneQuery(clone) } }),
  );
  const settings = dataOf(answered);
  const failure = useFailureOf()(answered);
  const failed = risk === '' ? null : failure;
  const skippedOf = (): ReadonlySet<string> => {
    if (risk === '' || settings === null) return NONE;
    const own = isRecord(template['gates']) ? template['gates'][risk] : undefined;
    const at = (key: string) => effectiveAt(settings, `flow.gates.${key}`);
    const gates = {
      ...Object.fromEntries(KEYS.map((key) => [key, at(key)])),
      recheck: { from: at('recheck.from'), below: at('recheck.below') },
    };
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the config's schema types each gate
    const gate: Gate = { ...gatesByRisk(gates as Gates)[risk], ...(isRecord(own) && own) };
    return skippedAt(template, risk, gate);
  };
  const picker: ReactNode = (
    <Box className="flows-risk">
      <Choice<RiskLevel | ''>
        name={text('ui.flows.risk')}
        value={risk}
        values={['', ...RISK_LEVELS]}
        label={(level) => text('ui.flows.risk.level', { level: level || 'all' })}
        choose={setRisk}
      />
      {failed !== null && <Failed message={failed} focus={false} />}
    </Box>
  );
  return { picker, skipped: skippedOf() };
};
