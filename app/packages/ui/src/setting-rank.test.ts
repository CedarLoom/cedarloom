import { actionRows, type JsonValue } from '@cedarloom/core';
import { describe, expect, it } from 'vitest';
import { isLooser, looserAnswers, loosening, turnedOffBy } from './setting-rank.ts';

const asks = (key: string, before: JsonValue, after: JsonValue): boolean =>
  loosening({ path: key.split('.'), effects: ['security'] }, before, after) !== null;

const critical = (key: string, before: JsonValue, after: JsonValue): boolean | undefined =>
  loosening({ path: key.split('.'), effects: [] }, before, after)?.critical;

// Each setting with a change that is looser; the way back is stricter.
const LOOSER: [string, JsonValue, JsonValue][] = [
  ['workMode', 'maintain', 'active'],
  ['workMode', null, 'active'],
  ['workMode', 'off', 'maintain'],
  ['repos.acme/site.watched', false, null],
  ['whoseWork', 'mine', 'mine-and-shared'],
  ['whoseWork', 'mine-and-shared', 'all'],
  ['try', null, [['pnpm', 'dev']]],
  ['autonomy.level', 'medium', 'full'],
  ['trustedAuthors', ['ada'], ['ada', 'bob']],
  ['reviewBots.logins', [], ['bot']],
  ['sensitivePaths', ['infra/**', 'db/**'], ['db/**']],
  ['ownerPaths.ciPaths.block', ['ci/**'], null],
  ['ownerPaths.ciPaths.allow', null, ['ci/**']],
  ['dispatchWorkflows', [], ['deploy.yml']],
  ['branchRules.approvals', 2, 1],
  ['branchRules.approvals', 1, null],
  ['branchRules.approvals', null, false],
  ['branchRules.signedCommits', true, false],
  ['branchRules.requiredChecks', ['test', 'lint'], ['test']],
  ['branchRules.mergeMethods', ['squash'], ['squash', 'merge']],
  ['branchRules.pathLimits', { paths: ['a/**'], maxFileSize: 10 }, { paths: ['a/**'], maxFileSize: 20 }],
  ['resumeOnReply', false, true],
  ['stacks', false, true],
  ['alerts.enabled', false, true],
  ['mode', 'here', 'away'],
  ['reviewFindings', 'summary', 'full'],
  ['monitor.issues', false, true],
  ['flow.default', 'builtin/implement-review', 'builtin/implement'],
  ['flow.reviews', 'high', 'critical'],
  ['flow.select', [{ when: { risk: ['high'] }, template: 'builtin/implement-review' }], []],
  ['flow.batch.flow', { high: 'builtin/implement-review' }, 'builtin/implement'],
  ['flow.gates.review', 'low', 'high'],
  ['flow.gates.recheck.from', 'high', 'critical'],
  ['flow.gates.recheck.below', 'blocking', 'never'],
  ['flow.gates.spec', 'critical', 'never'],
  ['flow.gates.securityReview', 'medium', 'critical'],
  ['flow.gates.criticalFixRounds', 2, 1],
  ['flow.followUps', 2, 3],
  ['flow.recheckShare', 0.25, 0.5],
  ['flow.growth.lines', 100, 200],
  ['flow.points.merge.before', [{ run: 'check' }], []],
  ['flow.points.followUp.redCiFix', null, [{ run: 'fix' }]],
  ['flow.triggers.alerts.enabled', false, true],
  ['features.guard', true, false],
  ['features.rules', true, false],
  ['features.judge', false, true],
  ['features.kaizen', false, true],
  ['guard.tools', {}, { read_mail: { reads: true } }],
  ['kaizen.auto.tokensPerWeek', null, 2_000_000],
  ['kaizen.auto.repos', ['acme/site'], null],
  ['kaizen.auto.hours', '22:00-06:00', '20:00-06:00'],
  ['mergeHours', '09:00-17:00', false],
  ['maxTokensPerWeek', 5_000_000, false],
  ['caps.tokens', true, false],
  ['usage.enabled', 'auto', false],
  ['daysKept', 7, 3],
  ['watch.logDays', 90, 30],
  ['bench.retainTrials', 100, 10],
  ['workerPermissionMode', 'auto', 'bypassPermissions'],
  ['sandbox', 'podman', 'none'],
  ['sandboxDomains', ['api.example.com'], ['api.example.com', 'example.com']],
  ['sandboxDomains', ['api.example.com'], null],
  ['sandboxNetwork', 'none', null],
  ['workers.tokens.github', null, { file: '/keys/token' }],
  ['repos.acme/site.path', null, '/work/site'],
  ['repos', {}, { 'acme/site': { path: '/work/site' } }],
  ['owners', { acme: { workMode: 'off' } }, {}],
];

describe('the looser direction of a setting', () => {
  it.each(LOOSER)('%s asks from %j to %j', (key, before, after) => {
    expect(asks(key, before, after)).toBe(true);
  });

  // The entry of an organization that switches it off asks both ways: with it goes what it held back.
  const oneWay = LOOSER.filter(([key]) => key !== 'owners');
  it.each(oneWay)('%s saves at once from %j back', (key, before, after) => {
    expect(asks(key, after, before)).toBe(false);
  });

  it.each([
    ['usage.lines.claude.weekly', 90, 99],
    ['maxWorkers', 2, 8],
    ['owners.acme.maxWorkers', 2, 8],
    ['maxTokensPerWeek', 5, 50],
    ['kaizen.auto.tokensPerWeek', 5, 50],
    ['models.build', 'fast', 'frontier'],
    ['mergeHours', false, '09:00-17:00'],
  ] as const)('%s asks in no direction', (key, before, after) => {
    expect(asks(key, before, after)).toBe(false);
  });

  it('reads the setting of an entry whose name holds dots', () => {
    const entry = ['repos', 'acme/site.io', 'workMode'];
    expect(loosening({ path: entry, effects: [] }, 'maintain', 'active')).not.toBeNull();
    expect(loosening({ path: entry, effects: [] }, 'active', 'maintain')).toBeNull();
  });

  it('asks about any change of a setting it does not know in a section of security', () => {
    expect(asks('later.key', 1, 2)).toBe(true);
    expect(loosening({ path: ['later', 'key'], effects: [] }, 1, 2)).toBeNull();
    expect(loosening({ path: ['repos', 'acme/site', 'later'], effects: [] }, 1, 2)).not.toBeNull();
  });

  it('includes critical work only where the change reaches it', () => {
    expect(critical('autonomy.level', 'low', 'high')).toBe(false);
    expect(critical('autonomy.level', 'low', 'full')).toBe(true);
    expect(critical('flow.gates.review', 'low', 'critical')).toBe(false);
    expect(critical('flow.gates.review', 'critical', 'never')).toBe(true);
    expect(critical('flow.reviews', 'low', 'high')).toBe(false);
    expect(critical('flow.reviews', 'high', 'never')).toBe(true);
    expect(critical('sandbox', 'podman', 'srt')).toBe(false);
    expect(critical('sandbox', 'srt', 'none')).toBe(true);
  });

  it("compares the user's own levels by what they answer", () => {
    const levels = { careful: { merge: { upTo: 'low' } } };
    const from = (level: string, to: string) =>
      loosening({ path: ['autonomy', 'level'], effects: [] }, level, to, levels);
    expect(from('none', 'careful')).toMatchObject({ critical: false });
    expect(from('full', 'careful')).toBeNull();
  });
});

describe('the order of a setting', () => {
  it('calls a value looser only where it lets more happen unasked', () => {
    expect(isLooser(['autonomy', 'level'], 'medium', 'full')).toBe(true);
    expect(isLooser(['autonomy', 'level'], 'full', 'medium')).toBe(false);
    expect(isLooser(['flow', 'gates', 'review'], 'low', 'never')).toBe(true);
    expect(isLooser(['flow', 'gates', 'spec'], 'critical', 'high')).toBe(false);
    expect(isLooser(['features', 'guard'], true, false)).toBe(true);
    expect(isLooser(['daysKept'], 30, 7)).toBe(false);
  });

  it('names the setting that turns another off', () => {
    expect(turnedOffBy('sandboxDomains', () => 'none')).toBe('sandbox');
    expect(turnedOffBy('sandboxDomains', () => 'srt')).toBeNull();
    expect(turnedOffBy('flow.batch.enabled', () => false)).toBeNull();
  });
});

const answers = (actions: Record<string, JsonValue>) => actionRows({ autonomy: { level: 'high', actions } });
const includesCritical = (from: Record<string, JsonValue>, to: Record<string, JsonValue>) =>
  looserAnswers('answers', answers(from), answers(to))?.critical ?? null;

it('an answer that takes in critical work never passes without a question that says so', () => {
  expect(includesCritical({ merge: 'ask' }, {})).toBe(false);
  for (const action of ['merge', 'questions', 'cappedStop', 'ready'])
    expect([action, includesCritical({}, { [action]: { upTo: 'critical' } })]).toEqual([action, true]);
  for (const action of ['closes', 'release'])
    expect([action, includesCritical({}, { [action]: 'notify' })]).toEqual([action, true]);
  expect(includesCritical({ closes: 'notify' }, { closes: 'allow' })).toBe(true);
  expect(includesCritical({ closes: 'notify' }, {})).toBeNull();
});
