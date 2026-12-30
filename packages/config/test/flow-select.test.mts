import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { FLOW, FlowValidationError } from '../src/flow.mts';
import { type LayeredRule, mergeSelectRules, normalizeLabels, type SelectFloor, type SelectInput, type SelectLayer, selectTemplate } from '../src/flow-select.mts';
import { mayReview, REVIEW_CHOICES, reviewChoice, reviewedRisks, reviewWrites } from '../src/review-choice.mts';

// Templates by id, as loadFlowById gives them: what selectTemplate reads is the id, the steps, the gates and followUps.
const medium = { recheck: 'always', spec: true };
const TEMPLATES: Record<string, object> = {
  'builtin/implement-review': { id: 'builtin/implement-review', steps: [{ id: 'build' }, { id: 'review' }] },
  strict: { id: 'strict', steps: [{ id: 'build' }], gates: { medium, critical: { fixRounds: 3 } }, followUps: 1 },
  docs: { id: 'docs', steps: [{ id: 'write' }] },
  chatty: { id: 'chatty', steps: [{ id: 'build' }], gates: { medium, critical: { fixRounds: 3 } }, followUps: 2 },
  // As strict for medium work, but at the config's critical fix rounds.
  'medium-only': { id: 'medium-only', steps: [{ id: 'build' }], gates: { medium }, followUps: 1 },
};
const floor: SelectFloor = { flow: FLOW, load: (id) => { const t = TEMPLATES[id]; if (!t) throw new Error(`flow template ${id}: not found`); return t as ReturnType<SelectFloor['load']>; } };
const run = (over: Partial<SelectInput> = {}): SelectInput => ({ risk: 'medium', repo: 'acme/app', paths: ['src/a.ts'], labels: [], ...over });
const layers = (...pairs: [SelectLayer, unknown][]) => pairs.reduce<LayeredRule[]>((rules, [layer, select]) => {
  const merged = mergeSelectRules(rules, select, layer);
  assert.deepEqual(merged.errors, []);
  return merged.rules;
}, []);

void test('flow select: labels compare normalized, the first matching rule picks, and a project rule may only tighten the owner\'s pick', () => {
  assert.deepEqual(normalizeLabels([' Ready ', 'READY', 'ｒｅａｄｙ', ' ', 'Docs']), ['ready', 'docs']);

  const owner = layers(
    ['user', [{ when: { labels: ['Docs'] }, template: 'docs', step: 'write' }, { when: { risk: ['medium'], paths: ['src/**'] }, template: 'strict' }]],
    ['local', [{ when: { repo: ['ACME/web'] }, template: 'docs' }]],
  );
  assert.deepEqual(selectTemplate([], 'builtin/implement-review', run(), floor), { template: 'builtin/implement-review', layer: 'default' });
  assert.deepEqual(selectTemplate(owner, 'builtin/implement-review', run({ labels: ['  DOCS'] }), floor), { template: 'docs', step: 'write', layer: 'user' });
  assert.deepEqual(selectTemplate(owner, 'builtin/implement-review', run(), floor), { template: 'strict', layer: 'user' });
  assert.deepEqual(selectTemplate(owner, 'builtin/implement-review', run({ paths: ['docs/a.md'] }), floor), { template: 'builtin/implement-review', layer: 'default' });
  assert.deepEqual(selectTemplate(owner, 'builtin/implement-review', run({ repo: 'acme/web' }), floor), { template: 'docs', layer: 'local' });
  assert.deepEqual(selectTemplate(owner, 'builtin/implement-review', run({ risk: 'high' }), floor), { template: 'builtin/implement-review', layer: 'default' });

  // A project rule picks a template as tight as the owner's pick or tighter.
  const tighter = layers(['user', []], ['project', [{ when: {}, template: 'strict' }]]);
  assert.deepEqual(selectTemplate(tighter, 'builtin/implement-review', run({ paths: [] }), floor), { template: 'strict', layer: 'project' });
  // One that loosens the owner's pick for the run's risk class, or allows more follow-ups, is refused.
  const looser = layers(['user', [{ when: { paths: ['src/**'] }, template: 'strict' }]], ['project', [{ when: {}, template: 'builtin/implement-review' }]]);
  assert.throws(() => selectTemplate(looser, 'builtin/implement-review', run(), floor), FlowValidationError);
  assert.deepEqual(selectTemplate(looser, 'builtin/implement-review', run({ paths: ['docs/a.md'] }), floor), { template: 'builtin/implement-review', layer: 'project' });
  const chatty = layers(['user', [{ when: {}, template: 'strict' }]], ['project', [{ when: {}, template: 'chatty' }]]);
  assert.throws(() => selectTemplate(chatty, 'builtin/implement-review', run(), floor), FlowValidationError);
  // A run's class can rise after the pick, so a project pick looser for another class is refused too.
  const later = layers(['user', [{ when: {}, template: 'strict' }]], ['project', [{ when: {}, template: 'medium-only' }]]);
  assert.throws(() => selectTemplate(later, 'builtin/implement-review', run(), floor), /gates\.critical\.fixRounds/);
  // A step the template lacks, or a template that does not load, is refused.
  assert.throws(() => selectTemplate(layers(['user', [{ when: {}, template: 'docs', step: 'build' }]]), 'builtin/implement-review', run(), floor), FlowValidationError);
  assert.throws(() => selectTemplate(layers(['project', [{ when: {}, template: 'missing' }]]), 'builtin/implement-review', run(), floor), /not found/);

  // A layer with a malformed rule adds none of its rules.
  const bad = mergeSelectRules(owner, [{ when: {}, template: 'strict' }, { when: { risk: ['urgent'] }, template: 'strict' }], 'project');
  assert.deepEqual([bad.rules, bad.errors.length], [owner, 1]);
  // A list of a rule holds each value once, whatever its name, and a list over the cap is named once, not each of its rules.
  assert.equal(mergeSelectRules([], [{ when: { labels: ['__proto__', '__proto__'] }, template: 'strict' }], 'user').errors.length, 1);
  assert.deepEqual(mergeSelectRules([], Array.from({ length: 51 }, () => ({ when: 1 })), 'project').errors, ['flow.select: must be a list of at most 50 rules']);
  // A project rule names no step: a run started past its reviews would skip them.
  assert.equal(mergeSelectRules([], [{ when: {}, template: 'builtin/implement-review', step: 'review' }], 'project').errors.length, 1);
});

void test('flow select: each review choice, set from any other, picks its flow for each risk, no write between drops a review both give, and a custom rule stays', () => {
  const [plain, review] = ['builtin/implement', 'builtin/implement-review'];
  const shipped: SelectFloor = { flow: FLOW, load: (id) => ({ id, steps: [{ id: 'build' }], ...(id === plain ? { noReviews: true } : {}) }) as unknown as ReturnType<SelectFloor['load']> };
  type Written = { default?: string; select?: unknown };
  const picks = (flow: Written) => (['low', 'medium', 'high', 'critical'] as const).map((risk) => selectTemplate(layers(['user', flow.select]), flow.default ?? plain, run({ risk }), shipped).template);
  const expected = { low: [review, review, review, review], medium: [plain, review, review, review], high: [plain, plain, review, review], critical: [plain, plain, plain, review], never: [plain, plain, plain, plain] };
  const reached = { low: ['low', 'medium', 'high', 'critical'], medium: ['medium', 'high', 'critical'], high: ['high', 'critical'], critical: ['critical'], never: [] };
  const set = (flow: Written, { key, value }: { key: string; value: unknown }): Written => { const { [key as 'select']: _held, ...rest } = flow; return value === null ? rest : { ...rest, [key]: value }; };
  for (const from of REVIEW_CHOICES) {
    const before = reviewWrites({}, from).reduce(set, {} as Written);
    assert.deepEqual([reviewChoice(before), picks(before), reviewedRisks(before)], [from, expected[from], reached[from]]);
    for (const to of REVIEW_CHOICES) {
      let flow = before;
      for (const write of reviewWrites(before, to)) {
        flow = set(flow, write);
        assert.ok(picks(flow).every((picked, i) => picked === review || expected[from][i] === plain || expected[to][i] === plain), `${from} to ${to}`);
      }
      assert.deepEqual([reviewChoice(flow), picks(flow)], [to, expected[to]], `${from} to ${to}`);
    }
  }
  const rule = { when: { risk: ['high', 'critical'] }, template: review };
  for (const own of [
    { select: [{ when: { labels: ['docs'] }, template: 'docs' }] },
    { select: [rule, { when: { risk: ['critical'] }, template: 'strict' }] },
    { select: [{ ...rule, step: 'build' }] },
    { select: [{ ...rule, '//': 'mine' }] },
    { select: [{ when: { risk: ['low', 'high', 'critical'] }, template: review }] },
    { default: 'builtin/shape' },
    { triggers: { implement: { flow: review } } },
    { batch: { flow: plain } },
  ]) assert.deepEqual([reviewChoice(own), ...REVIEW_CHOICES.map((choice) => reviewWrites(own, choice))], ['custom', [], [], [], [], []], JSON.stringify(own));
});

void test('flow select: the risks a flow with a review can run for, over the configs that hold together', () => {
  const review = 'builtin/implement-review', all = ['low', 'medium', 'high', 'critical'];
  // A project's rule comes before the owner's, and a rule that asks for the class alone leaves nothing of it to the ones after.
  assert.deepEqual(reviewedRisks({ select: [{ when: { risk: ['critical'] }, template: review }] }, { default: 'builtin/implement' }), ['critical']);
  assert.deepEqual(reviewedRisks({ select: [{ when: { risk: ['low'] }, template: 'builtin/implement' }] }, { default: review }), ['medium', 'high', 'critical']);
  assert.deepEqual(reviewedRisks({ select: [{ when: { risk: ['low'], labels: ['fast'] }, template: 'builtin/implement' }] }, { default: review }), all);
  assert.deepEqual(reviewedRisks({ default: 'builtin/implement' }, { default: review }), []);
  assert.deepEqual(reviewedRisks({ select: [{ when: {}, template: 'mine' }] }), all);
  assert.deepEqual(reviewedRisks({}, { batch: { enabled: true, flow: { medium: review } } }), ['medium']);
  assert.deepEqual(reviewedRisks({}, { batch: { flow: { medium: review } } }), []);
  // A batch takes no rule with a step and none of the project's, and holds no critical ticket.
  const plain = (rule: object) => [{ when: { risk: ['high', 'critical'] }, template: 'builtin/implement', ...rule }];
  assert.deepEqual(reviewedRisks({}, { default: review, batch: { enabled: true }, select: plain({ step: 'build' }) }), ['low', 'medium', 'high']);
  assert.deepEqual(reviewedRisks({ select: plain({}) }, { default: review, batch: { enabled: true } }), ['low', 'medium', 'high']);
  assert.deepEqual(reviewedRisks({}, { default: review, batch: { enabled: true }, select: plain({}) }), ['low', 'medium']);
  // A rule with a key this version does not know picks no run; a comment is no such key.
  const owner = { select: [{ when: { risk: ['high', 'critical'] }, template: review }] };
  assert.deepEqual(reviewedRisks({ select: plain({ priority: 1 }) }, owner), ['high', 'critical']);
  assert.deepEqual(reviewedRisks({ select: plain({ '//': 'why' }) }, owner), []);
  assert.deepEqual(reviewedRisks({ triggers: { 'pull-requests': { flow: review } } }), all);
  // mayReview names the shipped flows, whose files say which of them review.
  const folder = new URL('../../../plugins/cedarloom/skills/workflow/assets/flows/', import.meta.url);
  const files = readdirSync(folder).map((name) => ({ id: `builtin/${name.split('.')[0]}`, text: readFileSync(new URL(name, folder), 'utf8') }));
  const reviewing = files.filter(({ text }) => /"role": ?"review"/.test(text)).map(({ id }) => id);
  assert.deepEqual(files.filter(({ id }) => mayReview(id)).map(({ id }) => id), files.filter(({ id, text }) => reviewing.includes(id) || reviewing.some((one) => /"chain"/.test(text) && text.includes(`"${one}"`))).map(({ id }) => id));
});
