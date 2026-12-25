import { ChoiceRisk, type JsonValue, type SchemaNode } from '@cedarloom/core';
import { compiled } from './setting-draft.ts';

/** What the control of a setting that names a flow per risk level holds: the levels it takes and the flow of each. */
export interface RiskDraft {
  kind: 'risk';
  levels: readonly ChoiceRisk[];
  flows: Partial<Record<ChoiceRisk, string>>;
}

const takesFlow = ({ type, pattern = '^$' }: SchemaNode): boolean =>
  type === 'string' && compiled(pattern)?.test('builtin/implement') === true;

// The risk levels of a schema that takes one flow for all of them or one for each; null for any other schema.
const riskLevels = ({ oneOf = [] }: SchemaNode): ChoiceRisk[] | null => {
  const each = oneOf.find(({ properties }) => properties !== undefined)?.properties;
  if (each === undefined || oneOf.length !== 2 || !oneOf.some(takesFlow)) return null;
  const levels = ChoiceRisk.options.filter((risk) => each[risk] !== undefined && takesFlow(each[risk]));
  return levels.length === Object.keys(each).length ? levels : null;
};

/** The flow per risk level a setting is edited as, holding `value`, whose one flow stands for each level; null for any other schema. */
export const riskDraftOf = (node: SchemaNode, value: JsonValue | undefined): RiskDraft | null => {
  const levels = riskLevels(node);
  if (levels === null) return null;
  const flows = levels.flatMap((risk): [ChoiceRisk, string][] => {
    const flow = typeof value === 'object' && value !== null && !Array.isArray(value) ? value[risk] : value;
    return typeof flow === 'string' ? [[risk, flow]] : [];
  });
  return { kind: 'risk', levels, flows: Object.fromEntries(flows) };
};

/** The flow per risk level that is picked, undefined for none. */
export const riskValue = ({ levels, flows }: RiskDraft): JsonValue | undefined => {
  const picked = levels.flatMap((risk): [ChoiceRisk, string][] => {
    const flow = flows[risk] ?? '';
    return flow === '' ? [] : [[risk, flow]];
  });
  return picked.length === 0 ? undefined : Object.fromEntries(picked);
};
