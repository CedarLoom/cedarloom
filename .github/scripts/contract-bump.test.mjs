import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contractErrors, covered, derive, formatErrors } from './contract-bump.mjs';

const v = (major, minor) => ({ major, minor });
const schemas = (entries) => new Map(Object.entries(entries));
const todo = '{"type":"object","properties":{"steps":{"type":"array"}},"required":["steps"]}';
const list = '{"type":"array"}';
const released = schemas({ 'todo.schema.json': todo, 'list.schema.json': list });

test('contract derive: new fields or an added schema take the minor, nothing changed keeps the version', () => {
  const changed = schemas({
    'todo.schema.json': '{"$comment":"read by the panel","type":"object","properties":{"steps":{"type":"array"},"at":{"type":"string"}},"required":["at","steps"]}',
    'list.schema.json': list,
  });
  const added = schemas({ 'todo.schema.json': todo, 'list.schema.json': list, 'tasks.schema.json': list });
  for (const s of [changed, added]) assert.deepEqual(derive(v(1, 2), released, s), v(1, 3));
  assert.deepEqual(derive(v(1, 2), released, released), v(1, 2));
});

test('contract derive: a default removed, added or changed is an annotation, which takes the minor', () => {
  const withDefault = (value) => `{"type":"object","properties":{"near":{"type":"integer"${value}}},"required":["near"]}`;
  const shape = (value) => schemas({ 'thresholds.schema.json': withDefault(value) });
  for (const [from, to] of [[',"default":5', ''], ['', ',"default":5'], [',"default":5', ',"default":10']]) {
    assert.deepEqual(derive(v(1, 2), shape(from), shape(to)), v(1, 3), `${from} to ${to}`);
  }
});

test('contract derive: a field removed, renamed or retyped, a required name dropped, an enum or a constraint changed, or a removed schema take the major', () => {
  const breaks = [
    '{"type":"object","properties":{},"required":[]}',
    '{"type":"object","properties":{"stepList":{"type":"array"}},"required":["stepList"]}',
    '{"type":"object","properties":{"steps":{"anyOf":[{"type":"array"},{"type":"null"}]}},"required":["steps"]}',
    '{"type":"object","properties":{"steps":{"type":"array"}}}',
    '{"type":"object","properties":{"steps":{"type":"array","items":{"enum":["a"]}}},"required":["steps"]}',
    '{"type":"object","properties":{"steps":{"type":"array","maxItems":9}},"required":["steps"]}',
  ];
  const map = '{"type":"object","additionalProperties":{"type":"boolean"},"$defs":{"required":{"type":"string"}}}';
  breaks.push(
    ['{"type":"object","properties":{"beta":{"type":"string"}},"additionalProperties":{"type":"boolean"},"$defs":{"required":{"type":"string"}}}', map],
    ['{"type":"object","additionalProperties":{"type":"boolean"},"$defs":{"required":{"type":"string","pattern":"^a"}}}', map],
    ['{"type":"object","patternProperties":{"^x":{"type":"string"},"^y":{"type":"number"}}}', '{"type":"object","patternProperties":{"^x":{"type":"string"}}}'],
  );
  for (const entry of breaks) {
    const [text, was = todo] = Array.isArray(entry) ? entry : [entry];
    assert.deepEqual(derive(v(1, 2), schemas({ 'todo.schema.json': was, 'list.schema.json': list }), schemas({ 'todo.schema.json': text, 'list.schema.json': list })), v(2, 0), text);
  }
  assert.deepEqual(derive(v(1, 2), released, schemas({ 'todo.schema.json': todo })), v(2, 0));
});

test('contract derive: a document no outside reader is promised changes, comes and goes without a version, and one taken off the list takes the major', () => {
  const inner = schemas({ 'todo.schema.json': todo, 'list.schema.json': '{"type":"string"}', 'tasks.schema.json': list });
  assert.deepEqual(derive(v(1, 2), covered(released, ['todo']), covered(inner, ['todo'])), v(1, 2));
  assert.deepEqual(derive(v(1, 2), covered(inner, ['todo']), covered(released, ['todo'])), v(1, 2));
  assert.deepEqual(derive(v(1, 2), covered(released, null), covered(released, ['todo'])), v(2, 0));
  const provider = (type) => schemas({ 'providers/notify.schema.json': `{"type":"${type}"}` });
  assert.deepEqual(derive(v(1, 2), covered(provider('object'), []), covered(provider('array'), [])), v(2, 0));
});

test('contract check: two pull requests that each add a field keep the version, and only the release pull request moves it to the derived one', () => {
  const base = { version: v(1, 2), schemas: released };
  const a = schemas({ 'todo.schema.json': '{"type":"object","properties":{"steps":{"type":"array"},"a":{"type":"string"}},"required":["steps"]}', 'list.schema.json': list });
  const b = schemas({ 'todo.schema.json': todo, 'list.schema.json': list, 'tasks.schema.json': list });
  const title = 'feat(cli): a field';
  for (const s of [a, b]) assert.deepEqual(contractErrors(base, { version: v(1, 2), schemas: s }, v(1, 3), title), []);
  const release = 'chore(main): release cedarloom v0.49.0';
  assert.deepEqual(contractErrors(base, { version: v(1, 3), schemas: released }, v(1, 3), release), []);
  assert.deepEqual(contractErrors(base, { version: v(1, 4), schemas: a }, v(1, 3), title), ['cli/contract/contract.json changes only in the release pull request, which derives it from the schemas: keep 1.2 (now 1.4)']);
  // A release pull request before its version is written, as release-please leaves it.
  assert.deepEqual(contractErrors(base, { version: v(1, 2), schemas: a }, v(1, 3), release), ['cli/contract/contract.json: the release pull request takes 1.3, the version its schemas derive from the last release (now 1.2)']);
});

test('contract check: a break needs the title marked breaking', () => {
  const base = { version: v(1, 2), schemas: released };
  const head = { version: v(1, 2), schemas: schemas({ 'todo.schema.json': todo }) };
  const error = 'cli/contract: list.schema.json removed, no longer promised, or changed beyond new fields and annotations: the release raises the major, so mark the title breaking, as in feat!:';
  assert.deepEqual(contractErrors(base, head, v(2, 0), 'feat(cli): drop list'), [error]);
  for (const title of ['feat(cli)!: drop list', 'fix!: drop list']) assert.deepEqual(contractErrors(base, head, v(2, 0), title), [], title);
  // Without the title, as in a local check, the mark goes unchecked.
  assert.deepEqual(contractErrors(base, head, v(2, 0), null), []);
  // A schema the last release does not hold shipped nowhere: its break needs no mark; one it holds does.
  assert.deepEqual(contractErrors(base, head, v(2, 0), 'feat(cli): drop list', new Map([['todo.schema.json', '{}']])), []);
  assert.deepEqual(contractErrors(base, head, v(2, 0), 'feat(cli): drop list', new Map([['list.schema.json', released.get('list.schema.json')]])), [error]);
  // A break main already carries is no break of this pull request: it changes no schema against main.
  assert.deepEqual(contractErrors({ version: v(1, 2), schemas: head.schemas }, head, v(2, 0), 'feat(cli): more', released), []);
  // A schema this pull request changes breaks the release's, whatever main holds.
  assert.deepEqual(contractErrors({ version: v(1, 2), schemas: head.schemas }, { version: v(1, 2), schemas: schemas({ 'todo.schema.json': todo, 'list.schema.json': '{"type":"string"}' }) }, v(2, 0), 'feat(cli): more', released), [error]);
});

test('contract derive: a provider schema binds both sides, so a new field takes the major and an annotation the minor', () => {
  const provider = (extra) => schemas({ 'providers/notify.schema.json': `{"$defs":{"send.output":{"type":"object","additionalProperties":false,"properties":{"sent":{"type":"boolean"}${extra}}}}}` });
  assert.deepEqual(derive(v(1, 2), provider(''), provider(',"reason":{"type":"string"}')), v(2, 0));
  assert.deepEqual(derive(v(1, 2), provider(''), schemas({ 'providers/notify.schema.json': '{"description":"notify","$defs":{"send.output":{"type":"object","additionalProperties":false,"properties":{"sent":{"type":"boolean"}}}}}' })), v(1, 3));
});

test('format check: a published format schema that does more than gain an optional field needs the title marked breaking', () => {
  const file = 'site/schema/flow-chain.json';
  const chain = '{"type":"object","additionalProperties":false,"patternProperties":{"^//":{}},"properties":{"id":{"type":"string"},"risk":{"enum":["low","high"]}},"required":["id"]}';
  const base = schemas({ [file]: chain });
  const check = (from, to, title = 'feat(flow): a chain', shipped = null) => formatErrors(base, schemas({ [file]: chain.replace(from, to) }), title, shipped).length;
  // An optional field, a title and a description.
  assert.equal(check('"risk":{', '"note":{"type":"string"},"risk":{"title":"Risk","description":"Its class",'), 0);
  const breaks = [
    [',"risk":{"enum":["low","high"]}', ''],
    ['"risk":', '"class":'],
    ['["id"]', '["id","risk"]'],
    ['"required":["id"]', '"required":[]'],
    ['{"type":"string"}', '{"type":"string","maxLength":9}'],
    ['["low","high"]', '["low"]'],
    ['["low","high"]', '["low","high","critical"]'],
    ['"risk":{', '"//note":{"type":"string"},"risk":{'],
  ];
  for (const [from, to] of breaks) {
    assert.equal(check(from, to), 1, to);
    assert.equal(check(from, to, 'feat(flow)!: a chain'), 0, to);
    // No release shipped it.
    assert.equal(check(from, to, 'feat(flow): a chain', new Map()), 0, to);
  }
  assert.deepEqual(formatErrors(base, new Map(), 'feat: drop the chain'), ['site/schema/flow-chain.json removed, or changed beyond new optional fields and annotations: within a version of a file format only optional fields are added, so publish a new version at a new address or mark the title breaking, as in feat!:']);
  // main carries a break of the release's: a new field on top of it is none, a break of what both hold is.
  const shipped = schemas({ [file]: chain.replace('"risk":', '"class":') });
  assert.equal(check('"risk":{', '"note":{"type":"string"},"risk":{', 'feat: a note', shipped), 0);
  assert.equal(check('["id"]', '["id","risk"]', 'feat: a note', shipped), 1);
  // An object that takes any key: a new field narrows what that key may hold.
  assert.equal(formatErrors(schemas({ [file]: '{"type":"object"}' }), schemas({ [file]: '{"type":"object","properties":{"a":{"type":"string"}}}' }), 'feat: a').length, 1);
});
