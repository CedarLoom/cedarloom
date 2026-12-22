import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gradeModels, labelSources, overrideBelow, resolveRunModels } from '../src/model-override.mts';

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
const models = (labels, risk, { base = bases, by = () => 'me', agents = cfg } = {}) => {
  const { sources, ignored } = labelSources(labels, { model: 'cl:model', effort: 'cl:effort', vendor: 'cl:vendor' }, labels.map((label) => ({ label, at, labelUpdatedAt: at, actor: by(label) })), (login) => login === 'me', () => false);
  return { ...resolveRunModels(sources, base, risk, agents), ...(ignored.length ? { labels: ignored } : {}) };
};

test('override floor: review and verify never go below the class, every step of critical work neither; the build of other work may go down', () => {
  assert.deepEqual(models(['cl:model:review:fast'], 'elevated'), { ignored: [{ what: 'review: cl:model:review:fast', why: 'claude haiku medium ranks below claude opus high, the floor of review at elevated' }] });
  assert.deepEqual(models(['cl:model:build:fast'], 'critical'), { ignored: [{ what: 'build: cl:model:build:fast', why: 'claude haiku medium ranks below claude sonnet medium, the floor of build at critical' }] });
  assert.deepEqual(models(['cl:model:build:fast'], 'routine'), { build: { candidates: [{ agent: 'claude', model: 'haiku', effort: 'medium' }, { agent: 'codex', model: 'gpt-6-luna', effort: 'high' }], from: 'label', by: 'me', asked: ['cl:model:build:fast'] } });
  // Another agent's model goes by its grade: Codex's standard is below the review's frontier.
  assert.deepEqual(models(['cl:model:review:codex/gpt-6.1-terra'], 'routine').ignored, [{ what: 'review: cl:model:review:codex/gpt-6.1-terra', why: 'codex gpt-6.1-terra medium ranks below claude opus high, the floor of review at routine' }]);
  // Antigravity's frontier models carry their effort in their names: frontier is the review's grade, whatever Claude's effort.
  const withAgy = { agents: ['claude', 'antigravity'], grades: { ...grades, antigravity: { frontier: [{ model: 'gemini-4-neon-high' }], standard: [{ model: 'gemini-helium-high' }] } } };
  assert.deepEqual(models(['cl:model:review:antigravity/gemini-4-neon-high'], 'critical', { agents: withAgy }).review.candidates, [{ agent: 'antigravity', model: 'gemini-4-neon-high' }]);
});

test('override picks: a step\'s own target and effort win over the task\'s, each on its own; two labels for one field count for nothing', () => {
  assert.deepEqual(models(['cl:model:opus', 'cl:effort:build:max'], 'routine').build, { candidates: [{ agent: 'claude', model: 'opus', effort: 'max' }], from: 'label', by: 'me', asked: ['cl:model:opus', 'cl:effort:build:max'] });
  assert.deepEqual(models(['cl:model:codex', 'cl:model:review:frontier'], 'routine').review.candidates, [opus, { agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' }]);
  assert.deepEqual(models(['cl:model:fast', 'cl:model:opus'], 'routine'), { labels: [{ what: 'cl:model:opus', why: 'conflicts with cl:model:fast' }, { what: 'cl:model:fast', why: 'conflicts with another of the same scope' }] });
  // A non-writer's label is ignored before conflicts are judged, so it cancels no writer's.
  assert.deepEqual(models(['cl:model:opus', 'cl:model:fast'], 'routine', { by: (l) => (l === 'cl:model:fast' ? 'eve' : 'me') }).build.candidates, [opus]);
  // An effort a Codex candidate does not take leaves it out and keeps Claude's.
  assert.deepEqual(models(['cl:model:build:frontier', 'cl:effort:build:max'], 'routine').build.candidates, [{ agent: 'claude', model: 'opus', effort: 'max' }]);
});

test('override labels: one a login without write access added, or a label changed after its addition, is ignored with why', () => {
  const read = (added, ran = () => false) => labelSources(['cl:model:frontier'], { model: 'cl:model', effort: 'cl:effort', vendor: 'cl:vendor' }, added, (login) => login === 'me', ran);
  assert.deepEqual(read([{ label: 'cl:model:frontier', at, labelUpdatedAt: at, actor: 'eve' }]), { sources: [], ignored: [{ what: 'cl:model:frontier', why: 'added by eve, who has no write access' }] });
  assert.deepEqual(read([{ label: 'cl:model:frontier', at, labelUpdatedAt: '2026-12-02T00:00:00Z', actor: 'me' }]).ignored, [{ what: 'cl:model:frontier', why: 'the label was changed after its addition, as a rename to it would' }]);
  // A worker acts as the owner's login: a label added while a job of the task ran is not the owner's for sure.
  assert.deepEqual(read([{ label: 'cl:model:frontier', at, labelUpdatedAt: at, actor: 'me' }], (time) => time === at).ignored, [{ what: 'cl:model:frontier', why: 'added while a job of its task ran, as a worker could have' }]);
  // GitLab, Gitea and Forgejo cannot date a label's change, so a rename by someone without write access cannot be ruled out.
  assert.deepEqual(read([{ label: 'cl:model:frontier', at, labelUpdatedAt: '9999-12-31T23:59:59.000Z', actor: 'me' }]).ignored, [{ what: 'cl:model:frontier', why: 'the label was changed after its addition, as a rename to it would' }]);
  assert.deepEqual(models(['cl:model:antigravity'], 'routine').ignored, [{ what: 'build: cl:model:antigravity', why: 'antigravity is not among the agents of the user config (claude, codex)' }, { what: 'review: cl:model:antigravity', why: 'antigravity is not among the agents of the user config (claude, codex)' }, { what: 'verify: cl:model:antigravity', why: 'antigravity is not among the agents of the user config (claude, codex)' }]);
});

test('override record: a label value of any length or character is recorded as run.started accepts it', async () => {
  const { validateJournalEvent } = await import('@cedarloom/flow/journal');
  const odd = `cl:model:${'x'.repeat(150)}‍‮`;
  const m = models([odd, 'cl:effort:review:max', 'cl:effort:build:max', 'cl:model:build:opus'], 'routine');
  const { labels, ...run } = m;
  assert.doesNotThrow(() => validateJournalEvent({ event: 'run.started', repo: 'o/a', template: 'builtin/build', risk: 'routine', models: { ...run, ignored: [...(run.ignored ?? []), ...labels] }, seq: 1, at }));
});

test('override: the longer of two overlapping prefixes wins, and an agent alone keeps a fast class grade', () => {
  const { sources } = labelSources(['cl:effort:max'], { model: 'cl', effort: 'cl:effort', vendor: 'cl:vendor' }, [{ label: 'cl:effort:max', at, labelUpdatedAt: at, actor: 'me' }], (login) => login === 'me', () => false);
  assert.deepEqual(sources.map((s) => s.asked), [{ task: { effort: 'max' } }]);
  const fast = { agent: 'claude', model: 'haiku', effort: 'medium' };
  assert.deepEqual(models(['cl:model:build:codex'], 'routine', { base: { ...bases, build: [fast] } }).build.candidates, [{ agent: 'codex', model: 'gpt-6-luna', effort: 'high' }]);
});

test('override: a stored override is checked against the floors of the risk the run has risen to', () => {
  const floors = { build: [opus], review: [opus], verify: [opus] };
  assert.equal(overrideBelow('review', [sonnet], floors, 'routine', grades), 'claude sonnet medium ranks below claude opus high, the floor of review at routine');
  assert.equal(overrideBelow('build', [sonnet], floors, 'routine', grades), null);
  assert.equal(overrideBelow('build', [sonnet], floors, 'critical', grades), 'claude sonnet medium ranks below claude opus high, the floor of build at critical');
});

test('override vendor: a step takes vendor, model and effort each on its own; a vendor that serves no such model, or none, is refused with why', () => {
  assert.deepEqual(models(['cl:vendor:build:codex', 'cl:model:build:fast', 'cl:effort:build:xhigh'], 'routine').build, { candidates: [{ agent: 'codex', model: 'gpt-6-luna', effort: 'xhigh' }], from: 'label', by: 'me', asked: ['cl:model:build:fast', 'cl:effort:build:xhigh', 'cl:vendor:build:codex'] });
  // The task's vendor applies to a step with no vendor of its own.
  assert.deepEqual(models(['cl:vendor:codex', 'cl:vendor:review:claude', 'cl:model:frontier'], 'routine').review.candidates, [opus]);
  assert.deepEqual(models(['cl:vendor:codex', 'cl:model:frontier'], 'routine').build.candidates, [{ agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' }]);
  assert.deepEqual(models(['cl:vendor:build:codex', 'cl:model:build:opus'], 'routine').ignored, [{ what: 'build: cl:model:build:opus, cl:vendor:build:codex', why: 'codex does not serve opus' }]);
  assert.deepEqual(models(['cl:vendor:build:claude', 'cl:model:build:not-a-model'], 'routine').ignored, [{ what: 'build: cl:model:build:not-a-model, cl:vendor:build:claude', why: 'claude does not serve not-a-model' }]);
  assert.deepEqual(models(['cl:vendor:build:claude', 'cl:model:build:codex/gpt-6-luna'], 'routine').ignored, [{ what: 'build: cl:model:build:codex/gpt-6-luna, cl:vendor:build:claude', why: 'vendor claude and target codex name two vendors' }]);
  assert.deepEqual(models(['cl:vendor:build:gemini'], 'routine'), { labels: [{ what: 'cl:vendor:build:gemini', why: 'gemini is no vendor (claude, codex, antigravity, opencode)' }] });
  assert.deepEqual(models(['cl:vendor:build:antigravity'], 'routine').ignored, [{ what: 'build: cl:vendor:build:antigravity', why: 'antigravity is not among the agents of the user config (claude, codex)' }]);
});

test('override grades: the models of each grade come from the grade table of the config given, so two configs name them differently', () => {
  const other = { agents: ['codex'], grades: { codex: { frontier: [{ model: 'gpt-7', effort: 'high' }, { model: 'gpt-6.2-sol', effort: 'high' }] } } };
  assert.deepEqual(gradeModels(cfg), { claude: { frontier: ['opus'], standard: ['sonnet'], fast: ['haiku'] }, codex: { frontier: ['gpt-6.2-sol'], standard: ['gpt-6.1-terra'], fast: ['gpt-6-luna'] } });
  assert.deepEqual(gradeModels(other), { codex: { frontier: ['gpt-7', 'gpt-6.2-sol'] } });
});
