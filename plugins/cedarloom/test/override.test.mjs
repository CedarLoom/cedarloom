import assert from 'node:assert/strict';
import { test } from 'node:test';
import { labelSources, resolveRunModels } from '../core/model-override.mts';

const grades = {
  claude: { frontier: { model: 'opus', effort: 'high' }, standard: { model: 'sonnet', effort: 'medium' }, fast: { model: 'haiku', effort: 'medium' } },
  codex: { frontier: { model: 'gpt-6.2-sol', effort: 'high' }, standard: { model: 'gpt-6.1-terra', effort: 'medium' }, fast: { model: 'gpt-6-luna', effort: 'high' } },
};
const cfg = { agents: ['claude', 'codex'], grades };
const sonnet = { agent: 'claude', model: 'sonnet', effort: 'medium' };
const opus = { agent: 'claude', model: 'opus', effort: 'high' };
const bases = { build: [sonnet], review: [opus], verify: [opus] };
const at = '2026-12-01T00:00:00Z';
// The run models of labels each added by me, a writer, at risk.
const models = (labels, risk, base = bases) => {
  const { sources, ignored } = labelSources(labels, { model: 'cl:model', effort: 'cl:effort' }, labels.map((label) => ({ label, at, labelUpdatedAt: at, actor: 'me' })), (login) => login === 'me');
  return { ...resolveRunModels(sources, base, risk, cfg), ...(ignored.length ? { labels: ignored } : {}) };
};

test('override floor: review and verify never go below the class, every step of critical work neither; the build of other work may go down', () => {
  assert.deepEqual(models(['cl:model:review:fast'], 'elevated'), { ignored: [{ what: 'review: cl:model:review:fast', why: 'claude haiku medium ranks below claude opus high, the floor of review at elevated' }] });
  assert.deepEqual(models(['cl:model:build:fast'], 'critical'), { ignored: [{ what: 'build: cl:model:build:fast', why: 'claude haiku medium ranks below claude sonnet medium, the floor of build at critical' }] });
  assert.deepEqual(models(['cl:model:build:fast'], 'routine'), { build: { candidates: [{ agent: 'claude', model: 'haiku', effort: 'medium' }, { agent: 'codex', model: 'gpt-6-luna', effort: 'high' }], from: 'label', by: 'me', asked: ['cl:model:build:fast'] } });
  // Another agent's model goes by its grade: Codex's standard is below the review's frontier.
  assert.deepEqual(models(['cl:model:review:codex/gpt-6.1-terra'], 'routine').ignored, [{ what: 'review: cl:model:review:codex/gpt-6.1-terra', why: 'codex gpt-6.1-terra medium ranks below claude opus high, the floor of review at routine' }]);
});

test('override picks: a step\'s own target and effort win over the task\'s, each on its own; two labels for one field count for nothing', () => {
  assert.deepEqual(models(['cl:model:opus', 'cl:effort:build:max'], 'routine').build, { candidates: [{ agent: 'claude', model: 'opus', effort: 'max' }], from: 'label', by: 'me', asked: ['cl:model:opus', 'cl:effort:build:max'] });
  assert.deepEqual(models(['cl:model:codex', 'cl:model:review:frontier'], 'routine').review.candidates, [opus, { agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' }]);
  assert.deepEqual(models(['cl:model:fast', 'cl:model:opus'], 'routine'), { labels: [{ what: 'cl:model:opus', why: 'conflicts with cl:model:fast' }, { what: 'cl:model:fast', why: 'conflicts with another of the same scope' }] });
});

test('override labels: one a login without write access added, or a label changed after its addition, is ignored with why', () => {
  const read = (added) => labelSources(['cl:model:frontier'], { model: 'cl:model', effort: 'cl:effort' }, added, (login) => login === 'me');
  assert.deepEqual(read([{ label: 'cl:model:frontier', at, labelUpdatedAt: at, actor: 'eve' }]), { sources: [], ignored: [{ what: 'cl:model:frontier', why: 'added by eve, who has no write access' }] });
  assert.deepEqual(read([{ label: 'cl:model:frontier', at, labelUpdatedAt: '2026-12-02T00:00:00Z', actor: 'me' }]).ignored, [{ what: 'cl:model:frontier', why: 'the label was changed after its addition, as a rename to it would' }]);
  assert.deepEqual(models(['cl:model:antigravity'], 'routine').ignored, [{ what: 'build: cl:model:antigravity', why: 'antigravity is not among the agents of the user config (claude, codex)' }, { what: 'review: cl:model:antigravity', why: 'antigravity is not among the agents of the user config (claude, codex)' }, { what: 'verify: cl:model:antigravity', why: 'antigravity is not among the agents of the user config (claude, codex)' }]);
});
