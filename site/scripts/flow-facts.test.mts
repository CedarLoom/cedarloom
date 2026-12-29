import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {test} from 'node:test';
import {flowFacts, type Row} from './flow-facts.mts';

const facts = flowFacts();
const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
// Who acts in a row at each autonomy level of a risk, with ? where the step may ask the human.
const actors = (rows: Row[], name: string, risk: string) => {
  const row = rows.find((r) => r.name === name)!, from = facts.risks.indexOf(risk) * facts.levels.length;
  return row.at.slice(from, from + facts.levels.length).map((i) => `${row.views[i]!.actor}${row.views[i]!.asks ? '?' : ''}`).join(' ');
};

test('every shipped flow and every level of the settings schema is on the page', () => {
  const shipped = readdirSync(new URL('../../plugins/cedarloom/skills/workflow/assets/flows/', import.meta.url)).map((file) => file.replace(/\.(flow|chain)\.json$/, ''));
  assert.deepEqual(facts.flows.map(({id}) => id).sort(), shipped.sort());
  const {properties} = JSON.parse(read('packages/config/src/cedarloom.schema.json'));
  assert.deepEqual([...facts.risks, 'never'], properties.flow.properties.gates.properties.review.enum);
  // The schema is the project config's, which may not set full.
  assert.deepEqual(facts.levels, [...properties.autonomy.properties.level.enum, 'full']);
});

test('who acts follows the risk and the autonomy level', () => {
  const implement = facts.steps.implement!, review = facts.steps['implement-review']!, shape = facts.steps.shape!;
  assert.equal(actors(implement, 'Merge', 'low'), 'human watcher watcher watcher watcher');
  assert.equal(actors(implement, 'Merge', 'critical'), 'human human human human watcher');
  assert.equal(actors(implement, 'Build', 'high'), 'agent? agent? agent? agent agent');
  assert.equal(actors(review, 'Security review', 'high'), 'null null null null null');
  assert.equal(actors(review, 'Security review', 'critical'), 'reviewer reviewer reviewer reviewer reviewer');
  assert.equal(actors(review, 'Recheck', 'medium'), 'reviewer? reviewer? reviewer reviewer reviewer');
  assert.equal(actors(shape, 'Approve', 'low'), 'human human human human human');
});
