import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import type { HookCheck, HookSource } from '@cedarloom/config/config';
import { intakeServer, LOCALHOST, verifier, waiting } from '../src/intake.mts';

// PagerDuty's own test vector of its Go client (webhookv3_test.go in PagerDuty/go-pagerduty), whole, as the signature covers each byte.
const PAGERDUTY = {
  secret: 'lDQHScfUeXUKaQRNF+8XIiDKZ7XX3itBAYzwU0TARw8lJqRnkKl2iB1anSb0Z+IK',
  signature: 'v1=0c0b9495b893a39e70d1fea2fe11fbe0a825f88b9f67846f6cc07dd2bc5476cd',
  body: '{"event":{"id":"01BWDWL3NYY7LUFPZCC28QUCMK","event_type":"incident.priority_updated","resource_type":"incident","occurred_at":"2021-04-26T17:36:27.458Z","agent":{"html_url":"https://acme.pagerduty.com/users/PLH1HKV","id":"PLH1HKV","self":"https://api.pagerduty.com/users/PLH1HKV","summary":"Tenex Engineer","type":"user_reference"},"client":null,"data":{"id":"PGR0VU2","type":"incident","self":"https://api.pagerduty.com/incidents/PGR0VU2","html_url":"https://acme.pagerduty.com/incidents/PGR0VU2","number":2,"status":"triggered","title":"A little bump in the road","service":{"html_url":"https://acme.pagerduty.com/services/PF9KMXH","id":"PF9KMXH","self":"https://api.pagerduty.com/services/PF9KMXH","summary":"API Service","type":"service_reference"},"assignees":[{"html_url":"https://acme.pagerduty.com/users/PTUXL6G","id":"PTUXL6G","self":"https://api.pagerduty.com/users/PTUXL6G","summary":"User 123","type":"user_reference"}],"escalation_policy":{"html_url":"https://acme.pagerduty.com/escalation_policies/PUS0KTE","id":"PUS0KTE","self":"https://api.pagerduty.com/escalation_policies/PUS0KTE","summary":"Default","type":"escalation_policy_reference"},"teams":[{"html_url":"https://acme.pagerduty.com/teams/PFCVPS0","id":"PFCVPS0","self":"https://api.pagerduty.com/teams/PFCVPS0","summary":"Engineering","type":"team_reference"}],"priority":{"html_url":"https://acme.pagerduty.com/account/incident_priorities","id":"PSO75BM","self":"https://api.pagerduty.com/priorities/PSO75BM","summary":"P1","type":"priority_reference"},"urgency":"high","conference_bridge":{"conference_number":1000,"conference_url":"https://example.com"},"resolve_reason":null}}}',
};
// An issue alert in the shape Sentry documents, with fewer fields; openssl dgst -hmac signed it.
const SENTRY = {
  secret: 'example-client-secret-of-sentry',
  signature: '7e67181a54f8f00ee71a144e4f9e8c900464b009918cf7245782b618de4dc945',
  body: '{"action":"triggered","actor":{"id":"sentry","name":"Sentry","type":"application"},"data":{"event":{"event_id":"e4874d664c3540c1a32eab185f12c5ab","issue_id":"1117540176","issue_url":"https://sentry.io/api/0/issues/1117540176/","title":"ReferenceError: heck is not defined","user":{"email":"jane@example.com"},"web_url":"https://sentry.io/organizations/example-org/issues/1117540176/events/e4874d664c3540c1a32eab185f12c5ab/"},"triggered_rule":"Very Important Alert Rule!"}}',
};
// The example of the Standard Webhooks specification, signed in 2021.
const STANDARD = {
  secret: 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw',
  headers: { 'webhook-id': 'msg_p5jXN8AQM9LWM0D4loKWxJek', 'webhook-timestamp': '1614265330', 'webhook-signature': 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=' },
  body: '{"test": 2432232314}',
};
const TOKEN = 'example-token-of-a-script';
const secrets: Record<string, string> = { pagerduty: PAGERDUTY.secret, sentry: SENTRY.secret, standard: STANDARD.secret, script: TOKEN };
const source = (check: HookCheck, fields: Pick<HookSource, 'title' | 'link' | 'alert'>): HookSource => ({ repo: 'acme/app', ...check, secret: { file: '/unread' }, ...fields });
const sources = {
  pagerduty: source({ hmac: 'X-PagerDuty-Signature' }, { title: 'event.data.title', link: 'event.data.html_url' }),
  sentry: source({ hmac: 'Sentry-Hook-Signature' }, { title: 'data.event.title', link: 'data.event.web_url', alert: 'data.event.issue_id' }),
  standard: source({ standard: true }, { title: 'test' }),
  script: source({ token: 'Authorization' }, { title: 'title', link: 'link' }),
  unread: source({ token: 'Authorization' }, { title: 'title' }),
};

async function started(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'intake-')), clock = { now: Date.now(), woken: 0 }, lines: string[] = [];
  const verify = (sender: string) => { if (!secrets[sender]) throw new Error('no such file'); return verifier(sources[sender as 'script'], secrets[sender]); };
  const server = intakeServer({ sources, verify, dir, wake: () => { clock.woken++; }, warn: (line) => lines.push(line), now: () => clock.now });
  server.listen(0, LOCALHOST);
  await once(server, 'listening');
  t.after(() => server.close());
  const post = async (path: string, headers: Record<string, string>, body: string | ReadableStream, method = 'POST') =>
    (await fetch(`http://${LOCALHOST}:${(server.address() as AddressInfo).port}/hooks/${path}`, { method, headers, ...(method === 'GET' ? {} : { body, duplex: 'half' }) } as RequestInit)).status;
  const script = (doc: unknown, token = `Bearer ${TOKEN}`) => post('script', { authorization: token }, JSON.stringify(doc));
  const stored = () => waiting(dir).map(({ sender, file }) => { const { title, link } = JSON.parse(readFileSync(file, 'utf8')); return { sender, title, link }; }).sort((a, b) => a.sender.localeCompare(b.sender));
  return { dir, clock, lines, post, script, stored };
}

test('intake: recorded Sentry and PagerDuty deliveries are stored with title and link alone and wake the watcher', async (t) => {
  const { dir, clock, post, stored } = await started(t);
  assert.equal(await post('pagerduty', { 'x-pagerduty-signature': `v1=${'0'.repeat(64)},${PAGERDUTY.signature}` }, PAGERDUTY.body), 202);
  assert.equal(await post('sentry', { 'sentry-hook-signature': SENTRY.signature }, SENTRY.body), 202);
  assert.deepEqual(stored(), [
    { sender: 'pagerduty', title: 'A little bump in the road', link: 'https://acme.pagerduty.com/incidents/PGR0VU2' },
    { sender: 'sentry', title: 'ReferenceError: heck is not defined', link: 'https://sentry.io/organizations/example-org/issues/1117540176/events/e4874d664c3540c1a32eab185f12c5ab/' },
  ]);
  assert.equal(clock.woken, 2);
  const kept = readdirSync(join(dir, 'waiting')).map((name) => readFileSync(join(dir, 'waiting', name), 'utf8')).join('\n');
  assert.doesNotMatch(kept, /jane@example\.com|Tenex|Important Alert Rule/);
});

test('intake: a wrong signature, a changed body, a missing or wrong token and an old time are refused', async (t) => {
  const { clock, lines, post, script, stored } = await started(t);
  assert.equal(await post('sentry', { 'sentry-hook-signature': '0'.repeat(64) }, SENTRY.body), 401);
  assert.equal(await post('sentry', { 'sentry-hook-signature': SENTRY.signature }, `${SENTRY.body} `), 401);
  assert.equal(await post('sentry', {}, SENTRY.body), 401);
  assert.equal(await script({ title: 'x' }, 'Bearer wrong-token-of-a-script'), 401);
  assert.equal(await post('script', {}, '{"title":"x"}'), 401);
  // Its signature is right, its time is not.
  assert.equal(await post('standard', STANDARD.headers, STANDARD.body), 401);
  assert.match(lines.at(-1)!, /too old/);
  const now = String(Math.floor(Date.now() / 1000)), key = Buffer.from('MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw', 'base64');
  const signature = `v1,${createHmac('sha256', key).update(`msg_1.${now}.${STANDARD.body}`).digest('base64')}`;
  assert.equal(await post('standard', { 'webhook-id': 'msg_1', 'webhook-timestamp': now, 'webhook-signature': signature }, STANDARD.body), 202);
  assert.deepEqual([stored(), clock.woken], [[{ sender: 'standard', title: '2432232314', link: null }], 1]);
});

test('intake: a repeat, an oversized body and a flood are refused', async (t) => {
  const { clock, post, script, stored } = await started(t);
  const sentry = () => post('sentry', { 'sentry-hook-signature': SENTRY.signature }, SENTRY.body);
  assert.deepEqual([await sentry(), await sentry()], [202, 409]);
  assert.equal(await script({ title: 'x'.repeat(2 ** 20) }), 413);
  // One that names no length is cut off while it arrives.
  const chunk = new TextEncoder().encode('x'.repeat(2 ** 16));
  let sent = 0;
  // The connection may end before the client reads the answer.
  const endless = new ReadableStream({ pull(c) { if (sent++ < 64) c.enqueue(chunk); else c.close(); } });
  assert.equal(await post('script', { authorization: `Bearer ${TOKEN}` }, endless).catch(() => 413), 413);
  assert.equal(stored().length, 1);
  // Those that fail the check use up none of the sender's 30.
  for (let i = 0; i < 40; i++) assert.equal(await script({ title: `Disk ${i}` }, 'Bearer wrong-token-of-a-script'), 401);
  for (let i = 0; i < 30; i++) assert.equal(await script({ title: `Disk ${i}` }), 202);
  assert.equal(await script({ title: 'Disk 30' }), 429);
  clock.now += 61_000;
  assert.equal(await script({ title: 'Disk 30' }), 202);
});

test('intake: only a POST of a known sender without a query passes, and a bad link or body files nothing', async (t) => {
  const { lines, post, script, stored } = await started(t);
  const token = { authorization: `Bearer ${TOKEN}` };
  assert.equal(await post(`script?token=${TOKEN}`, {}, '{"title":"x"}'), 404);
  assert.equal(await post('nobody', token, '{"title":"x"}'), 404);
  assert.equal(await post('script', token, '', 'GET'), 405);
  assert.equal(await post('script', token, 'title=x'), 400);
  assert.equal(await script({ name: 'x' }), 422);
  assert.equal(await post('unread', token, '{"title":"x"}'), 503);
  assert.equal(await script({ title: 'Disk\n<!-- full -->', link: 'javascript:alert(1)' }), 202);
  assert.deepEqual(stored(), [{ sender: 'script', title: 'Disk <!-- full -->', link: null }]);
  assert.doesNotMatch(lines.join('\n'), new RegExp(TOKEN));
});
