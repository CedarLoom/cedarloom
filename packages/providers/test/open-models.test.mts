import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { pickReviewer } from '@cedarloom/config/config';
import { readFileSync } from 'node:fs';
import { MODEL_PROVIDERS, routes, routeStates } from '../src/model/registry.mts';
import { hosted } from '../src/model/hosted.mts';
import { openaiCompatible } from '../src/model/openai-compatible.mts';

// A local server whose paths answer [status, listed ids]; any other path 404. Its base URL, and close.
async function server(paths: Record<string, [status: number, ids?: string[]]>) {
  const s = createServer((req, res) => {
    const [status, ids = []] = paths[req.url ?? ''] ?? [404];
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ object: 'list', data: ids.map((id) => ({ id, object: 'model' })) }));
  });
  await new Promise<void>((done) => s.listen(0, '127.0.0.1', done));
  return { baseUrl: `http://127.0.0.1:${(s.address() as AddressInfo).port}/v1`, close: () => new Promise((done) => s.close(done)) };
}

test('an open model has a route only where its provider is configured, takes the credential now and serves it', async () => {
  const up = await server({ '/v1/models': [200, ['openai/gpt-oss-20b']], '/v1/key': [200] });
  const serving = await server({ '/v1/models': [200, ['openai/gpt-oss-120b-hosted']], '/v1/key': [200] });
  const refused = await server({ '/v1/models': [401, ['openai/gpt-oss-20b']] });
  const down = await server({ '/v1/models': [502, ['openai/gpt-oss-20b']] });
  // A gateway whose model list answers without a key, while its key path refuses a bad one.
  const badKey = await server({ '/v1/models': [200, ['openai/gpt-oss-120b-hosted']], '/v1/key': [401] });
  const gone = await server({});
  await gone.close();
  const models = ['openai/gpt-oss-20b', 'openai/gpt-oss-120b'];
  const none = { 'openai/gpt-oss-20b': null, 'openai/gpt-oss-120b': null };
  try {
    assert.deepEqual(await routes(models, {}, [openaiCompatible]), none);
    assert.deepEqual(await routes(models, { OPENAI_COMPATIBLE_BASE_URL: up.baseUrl }, [openaiCompatible]), { 'openai/gpt-oss-20b': 'openai-compatible/openai/gpt-oss-20b', 'openai/gpt-oss-120b': null });
    for (const at of [refused, down, gone]) assert.deepEqual(await routes(models, { OPENAI_COMPATIBLE_BASE_URL: at.baseUrl, OPENAI_COMPATIBLE_API_KEY: 'k' }, [openaiCompatible]), none);
    // A hosted route serves the models it maps, under its own ids, and is tried before the next route.
    const gateway = (baseUrl: string) => hosted('gateway', 'GATEWAY_KEY', baseUrl, { 'openai/gpt-oss-120b': 'openai/gpt-oss-120b-hosted' }, '/key');
    assert.deepEqual(await routes(models, { GATEWAY_KEY: 'k', OPENAI_COMPATIBLE_BASE_URL: up.baseUrl }, [gateway(serving.baseUrl), openaiCompatible]), { 'openai/gpt-oss-20b': 'openai-compatible/openai/gpt-oss-20b', 'openai/gpt-oss-120b': 'gateway/openai/gpt-oss-120b-hosted' });
    // A hosted route that takes the key and no longer lists the model is left out, and says which id it lacks.
    assert.deepEqual(await routes(models, { GATEWAY_KEY: 'k' }, [gateway(up.baseUrl)]), none);
    assert.deepEqual(await routeStates(models, { GATEWAY_KEY: 'k' }, [gateway(up.baseUrl)]), [{ name: 'gateway', serves: [], lacks: ['openai/gpt-oss-120b-hosted'] }]);
    assert.deepEqual(await routes(models, { OPENAI_COMPATIBLE_BASE_URL: up.baseUrl }, [gateway(serving.baseUrl)]), none);
    assert.deepEqual(await routes(models, { GATEWAY_KEY: 'bad' }, [gateway(badKey.baseUrl)]), none);
  } finally {
    await Promise.all([up, serving, refused, down, badKey].map((s) => s.close()));
  }
});

test('an OpenCode pick takes the first available model of the grade and never a lower grade', () => {
  const grades = { opencode: { frontier: [{ model: 'a/frontier-1' }, { model: 'a/frontier-2' }], standard: [{ model: 'a/standard' }], fast: [{ model: 'a/fast' }] } };
  const reviewer: Parameters<typeof pickReviewer>[0] = { grade: 'frontier', candidates: [], layer: 'default' };
  const pick = (available: Record<string, string>) => pickReviewer(reviewer, 'opencode', grades, () => [], {}, (models) => Object.fromEntries(models.map((m) => [m, available[m] ?? null])));
  assert.deepEqual(pick({ 'a/frontier-2': 'p/frontier-2', 'a/fast': 'p/fast' }), { agent: 'opencode', model: 'p/frontier-2' });
  assert.equal(pick({ 'a/standard': 'p/standard', 'a/fast': 'p/fast' }), undefined);
});

test('a route sends credentials only over https or loopback http, rejects non-http schemes, and follows no redirect', async () => {
  const model = 'openai/gpt-oss-20b';
  const okFetcher = async () => new Response(JSON.stringify({ data: [{ id: model }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  const refused = [
    { OPENAI_COMPATIBLE_BASE_URL: 'http://example.com/v1', OPENAI_COMPATIBLE_API_KEY: 'secret' },
    { OPENAI_COMPATIBLE_BASE_URL: 'http://localhost.example/v1', OPENAI_COMPATIBLE_API_KEY: 'secret' },
    { OPENAI_COMPATIBLE_BASE_URL: 'http://127.0.0.1.example/v1', OPENAI_COMPATIBLE_API_KEY: 'secret' },
    { OPENAI_COMPATIBLE_BASE_URL: 'http://localhost@example.com/v1' },
    { OPENAI_COMPATIBLE_BASE_URL: 'http://user:pass@example.com/v1' },
    { OPENAI_COMPATIBLE_BASE_URL: 'ftp://example.com/v1' },
    { OPENAI_COMPATIBLE_BASE_URL: 'file:///tmp/v1' },
    { OPENAI_COMPATIBLE_BASE_URL: 'https://', OPENAI_COMPATIBLE_API_KEY: 'secret' },
    { OPENAI_COMPATIBLE_BASE_URL: 'http://' },
  ];
  for (const env of refused) assert.deepEqual(await routes([model], env, [openaiCompatible], okFetcher), { [model]: null });
  const allowed = [
    { OPENAI_COMPATIBLE_BASE_URL: 'https://example.com/v1', OPENAI_COMPATIBLE_API_KEY: 'secret' },
    { OPENAI_COMPATIBLE_BASE_URL: 'http://example.com/v1' },
    { OPENAI_COMPATIBLE_BASE_URL: 'http://localhost:8000/v1', OPENAI_COMPATIBLE_API_KEY: 'secret' },
    { OPENAI_COMPATIBLE_BASE_URL: 'http://127.0.0.1:8000/v1', OPENAI_COMPATIBLE_API_KEY: 'secret' },
    { OPENAI_COMPATIBLE_BASE_URL: 'http://[::1]:8000/v1', OPENAI_COMPATIBLE_API_KEY: 'secret' },
  ];
  for (const env of allowed) assert.deepEqual(await routes([model], env, [openaiCompatible], okFetcher), { [model]: `openai-compatible/${model}` });
  // A 302 redirect to a working models list is refused rather than followed with credentials.
  const redirect = createServer((req, res) => {
    if (req.url === '/v1/models') { res.writeHead(302, { location: '/v1/other' }); return void res.end(); }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ data: [{ id: model }] }));
  });
  await new Promise<void>((done) => redirect.listen(0, '127.0.0.1', done));
  try {
    assert.deepEqual(await routes([model], { OPENAI_COMPATIBLE_BASE_URL: `http://127.0.0.1:${(redirect.address() as AddressInfo).port}/v1`, OPENAI_COMPATIBLE_API_KEY: 'secret' }, [openaiCompatible]), { [model]: null });
  } finally {
    await new Promise((done) => redirect.close(done));
  }
});

test('the default grade table names each model at one grade per agent, and every model provider maps only models it lists', () => {
  type Row = { model: string };
  const { grades }: { grades: Record<string, Record<string, Row | Row[]>> } = JSON.parse(readFileSync(new URL('../../config/src/models.json', import.meta.url), 'utf8'));
  const modelsOf = (row: Row | Row[]) => (Array.isArray(row) ? row : [row]).map((r) => r.model);
  for (const [agent, rows] of Object.entries(grades)) {
    const all = Object.values(rows).flatMap(modelsOf);
    assert.deepEqual(all, [...new Set(all)], `${agent}: a model sits at two grades`);
  }
  const listed = new Set(Object.values(grades['opencode'] ?? {}).flatMap(modelsOf));
  for (const p of MODEL_PROVIDERS) if (p.ids !== 'any') for (const model of Object.keys(p.ids)) assert.ok(listed.has(model), `${p.name} maps ${model}, which no grade lists`);
});
