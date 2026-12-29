// Which tickets a second agent reviews, as one choice over the settings that pick a ticket's flow, and the risk classes a flow with a review
// can run for at all. The app bundles this module, so it and what it imports hold no Node import.
import { type Risk, RISKS } from '@cedarloom/shared/ranks';

export const REVIEW_CHOICES = ['none', 'high', 'all'] as const;
export type ReviewChoice = (typeof REVIEW_CHOICES)[number];
// The template flow.default names until a layer sets it, which reviews nothing, and the one with reviews.
export const DEFAULT_FLOW = 'builtin/implement';
const REVIEW_FLOW = 'builtin/implement-review';
const REVIEWED: readonly string[] = ['high', 'critical'] satisfies Risk[];

const objectOf = (v: unknown): Record<string, unknown> => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const listOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const onlyKeys = (o: Record<string, unknown>, keys: string[]) => Object.keys(o).every((k) => keys.includes(k));
const uncommented = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith('//')));

// Whether rule is the one the choice high writes; any other, one with a comment too, is the owner's own.
function isChoiceRule(rule: unknown): boolean {
  const { when, template } = objectOf(rule), risks = listOf(objectOf(when)['risk']);
  return template === REVIEW_FLOW && onlyKeys(objectOf(rule), ['when', 'template']) && onlyKeys(objectOf(when), ['risk']) && risks.length === REVIEWED.length && REVIEWED.every((risk) => risks.includes(risk));
}

// What flow, a config's section flow as its file holds it, chooses: custom where settings of the owner's own pick the flow of a ticket.
export function reviewChoice(flow: unknown): ReviewChoice | 'custom' {
  const { default: picked = DEFAULT_FLOW, select, triggers, batch } = objectOf(flow), rules = listOf(select);
  if (!rules.every(isChoiceRule) || objectOf(objectOf(triggers)['implement'])['flow'] !== undefined || objectOf(batch)['flow'] !== undefined) return 'custom';
  if (picked === REVIEW_FLOW) return 'all';
  if (picked !== DEFAULT_FLOW) return 'custom';
  return rules.length ? 'high' : 'none';
}

// The settings below flow to write in turn, null to remove one, so that flow gives choice: none over settings of the owner's own. What adds
// a review comes first, so a second write that fails takes the review of no ticket.
export function reviewWrites(flow: unknown, choice: ReviewChoice): { key: 'default' | 'select'; value: string | { when: { risk: string[] }; template: string }[] | null }[] {
  const held = reviewChoice(flow);
  if (held === 'custom' || held === choice) return [];
  const { default: picked, select } = objectOf(flow);
  const all = { key: 'default' as const, value: choice === 'all' ? REVIEW_FLOW : null, change: (picked === REVIEW_FLOW) !== (choice === 'all') };
  const rule = { key: 'select' as const, value: choice === 'high' ? [{ when: { risk: [...REVIEWED] }, template: REVIEW_FLOW }] : null, change: listOf(select).length > 0 !== (choice === 'high') };
  return (choice === 'high' ? [rule, all] : [all, rule]).filter(({ change }) => change).map(({ key, value }) => ({ key, value }));
}

// Whether a run of the flow or chain id may review: of the shipped ones the two that do, and any other, whose file is not read here.
export const mayReview = (id: unknown): boolean => typeof id === 'string' && (!id.startsWith('builtin/') || id === REVIEW_FLOW || id === 'builtin/full');

type Rule = { when: Record<string, unknown>; template?: unknown; step?: unknown };
// The rules of a section's flow.select, without their comments.
const rulesOf = ({ select }: Record<string, unknown>) => listOf(select).map((rule): Rule => { const own = uncommented(objectOf(rule)); return { ...own, when: uncommented(objectOf(own['when'])) }; });
// Whether a project's rule can pick a run: mergeSelectRules (flow-select.mts), which loads Node, drops one with a key it does not know.
const isKnown = (rule: Rule) => onlyKeys(rule, ['when', 'template', 'step']) && onlyKeys(rule.when, ['risk', 'repo', 'paths', 'labels']);

// The risk classes for which the sections flow of the configs that hold together, the project's and then the owner's, the most specific first,
// may start a flow with a review: by a rule of flow.select or flow.default, a batch's flow while batches are on, or the flow a trigger sets.
// The gates of any other class change no run.
export function reviewedRisks(project: unknown, ...owners: unknown[]): Risk[] {
  const sections = [project, ...owners].map(objectOf);
  if (sections.some(({ triggers }) => Object.values(objectOf(triggers)).some((trigger) => mayReview(objectOf(trigger)['flow'])))) return [...RISKS];
  const own = sections.slice(1), ownRules = own.flatMap(rulesOf), rules = [...rulesOf(objectOf(project)).filter(isKnown), ...ownRules];
  const picked = sections.map((section) => section['default']).find((id) => id !== undefined);
  const batches = own.map(({ batch }) => objectOf(batch)), isBatching = batches.map(({ enabled }) => enabled).find((on) => on !== undefined) === true;
  const implement = own.map(({ triggers }) => objectOf(objectOf(triggers)['implement'])['flow']).find((id) => id !== undefined);
  const takes = ({ when }: Rule, risk: Risk) => when['risk'] === undefined || listOf(when['risk']).includes(risk);
  // The flow of a batch, as batchOf (settings-flow.mts) picks it: no rule of the project's or with a step counts.
  const batchFlow = (risk: Risk) => batches.map(({ flow }) => (typeof flow === 'string' ? flow : objectOf(flow)[risk])).find((id) => id !== undefined)
    ?? implement ?? ownRules.find((rule) => rule.step === undefined && onlyKeys(rule.when, ['risk']) && takes(rule, risk))?.template ?? picked;
  return RISKS.filter((risk) => {
    // No batch holds a critical ticket.
    if (isBatching && risk !== 'critical' && mayReview(batchFlow(risk))) return true;
    const matching = rules.filter((rule) => takes(rule, risk));
    // The first rule that asks for nothing but the class takes every run left.
    const last = matching.findIndex(({ when }) => onlyKeys(when, ['risk']));
    return (last < 0 ? [...matching.map(({ template }) => template), picked] : matching.slice(0, last + 1).map(({ template }) => template)).some(mayReview);
  });
}
