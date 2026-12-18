import assert from 'node:assert/strict';
import test from 'node:test';
import { FLOW, FlowValidationError } from '../core/flow.mts';
import { mergeSelectRules, normalizeLabels, selectTemplate } from '../core/flow-select.mts';

// Templates by id, as loadFlowById gives them: what selectTemplate reads is the id, the steps, the gates and followUps.
const routine = { recheck: 'always', spec: true };
const TEMPLATES = {
  'builtin/default': { id: 'builtin/default', steps: [{ id: 'build' }, { id: 'review' }] },
  strict: { id: 'strict', steps: [{ id: 'build' }], gates: { routine, critical: { fixRounds: 3 } }, followUps: 1 },
  docs: { id: 'docs', steps: [{ id: 'write' }] },
  chatty: { id: 'chatty', steps: [{ id: 'build' }], gates: { routine, critical: { fixRounds: 3 } }, followUps: 2 },
  // As strict for routine work, but at the config's critical fix rounds.
  'routine-only': { id: 'routine-only', steps: [{ id: 'build' }], gates: { routine }, followUps: 1 },
  // The repository's own template of an id the owner's user template has.
  shadowed: { id: 'shadowed', steps: [{ id: 'build' }] },
};
const OWNER_TEMPLATES = { shadowed: { ...TEMPLATES.strict, id: 'shadowed' } };
const floor = { flow: FLOW, load: (id, owner) => { const t = (owner && OWNER_TEMPLATES[id]) || TEMPLATES[id]; if (!t) throw new Error(`flow template ${id}: not found`); return t; } };
const run = (over = {}) => ({ risk: 'routine', repo: 'acme/app', paths: ['src/a.ts'], labels: [], ...over });
const keys = (value, at, allowed) => Object.keys(value).filter((k) => !allowed.includes(k)).map((k) => `${at}.${k}: unknown key`);
const layers = (...pairs) => pairs.reduce((rules, [layer, select]) => {
  const merged = mergeSelectRules(rules, select, layer, keys);
  assert.deepEqual(merged.errors, []);
  return merged.rules;
}, []);

test('flow select: labels compare normalized, the first matching rule picks, and a project rule may only tighten the owner\'s pick', () => {
  assert.deepEqual(normalizeLabels([' Ready ', 'READY', 'ｒｅａｄｙ', ' ', 'Docs']), ['ready', 'docs']);

  const owner = layers(
    ['user', [{ when: { labels: ['Docs'] }, template: 'docs', step: 'write' }, { when: { risk: ['routine'], paths: ['src/**'] }, template: 'strict' }]],
    ['local', [{ when: { repo: ['ACME/web'] }, template: 'docs' }]],
  );
  assert.deepEqual(selectTemplate([], 'builtin/default', run(), floor), { template: 'builtin/default', layer: 'default' });
  assert.deepEqual(selectTemplate(owner, 'builtin/default', run({ labels: ['  DOCS'] }), floor), { template: 'docs', step: 'write', layer: 'user' });
  assert.deepEqual(selectTemplate(owner, 'builtin/default', run(), floor), { template: 'strict', layer: 'user' });
  assert.deepEqual(selectTemplate(owner, 'builtin/default', run({ paths: ['docs/a.md'] }), floor), { template: 'builtin/default', layer: 'default' });
  assert.deepEqual(selectTemplate(owner, 'builtin/default', run({ repo: 'acme/web' }), floor), { template: 'docs', layer: 'local' });
  assert.deepEqual(selectTemplate(owner, 'builtin/default', run({ risk: 'elevated' }), floor), { template: 'builtin/default', layer: 'default' });

  // A project rule picks a template as tight as the owner's pick or tighter.
  const tighter = layers(['user', []], ['project', [{ when: {}, template: 'strict' }]]);
  assert.deepEqual(selectTemplate(tighter, 'builtin/default', run({ paths: [] }), floor), { template: 'strict', layer: 'project' });
  // One that loosens the owner's pick for the run's risk class, or allows more follow-ups, is refused.
  const looser = layers(['user', [{ when: { paths: ['src/**'] }, template: 'strict' }]], ['project', [{ when: {}, template: 'builtin/default' }]]);
  assert.throws(() => selectTemplate(looser, 'builtin/default', run(), floor), FlowValidationError);
  assert.deepEqual(selectTemplate(looser, 'builtin/default', run({ paths: ['docs/a.md'] }), floor), { template: 'builtin/default', layer: 'project' });
  const chatty = layers(['user', [{ when: {}, template: 'strict' }]], ['project', [{ when: {}, template: 'chatty' }]]);
  assert.throws(() => selectTemplate(chatty, 'builtin/default', run(), floor), FlowValidationError);
  // A run's class can rise after the pick, so a project pick looser for another class is refused too.
  const later = layers(['user', [{ when: {}, template: 'strict' }]], ['project', [{ when: {}, template: 'routine-only' }]]);
  assert.throws(() => selectTemplate(later, 'builtin/default', run(), floor), /gates\.critical\.fixRounds/);
  // The owner's pick is the owner's template of its id, not the repository's.
  const shadow = layers(['user', [{ when: {}, template: 'shadowed' }]], ['project', [{ when: {}, template: 'builtin/default' }]]);
  assert.throws(() => selectTemplate(shadow, 'builtin/default', run(), floor), FlowValidationError);
  // A step the template lacks, or a template that does not load, is refused.
  assert.throws(() => selectTemplate(layers(['user', [{ when: {}, template: 'docs', step: 'build' }]]), 'builtin/default', run(), floor), FlowValidationError);
  assert.throws(() => selectTemplate(layers(['project', [{ when: {}, template: 'missing' }]]), 'builtin/default', run(), floor), /not found/);

  // A layer with a malformed rule adds none of its rules.
  const bad = mergeSelectRules(owner, [{ when: {}, template: 'strict' }, { when: { risk: ['urgent'] }, template: 'strict' }], 'project', keys);
  assert.deepEqual([bad.rules, bad.errors.length], [owner, 1]);
  // A project rule names no step: a run started past its reviews would skip them.
  assert.equal(mergeSelectRules([], [{ when: {}, template: 'builtin/default', step: 'review' }], 'project', keys).errors.length, 1);
});
