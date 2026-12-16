import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { pickReviewer } from '../core/config.mts';
import { routes } from '../providers/model/contract.mts';
import { hosted } from '../providers/model/hosted.mts';
import { openaiCompatible } from '../providers/model/openai-compatible.mts';

// A local OpenAI-compatible server: GET /models answers status with the ids listed; its base URL, and close.
async function server(status, ids = []) {
  const s = createServer((req, res) => {
    res.writeHead(req.url === '/v1/models' ? status : 404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ object: 'list', data: ids.map((id) => ({ id, object: 'model' })) }));
  });
  await new Promise((done) => s.listen(0, '127.0.0.1', done));
  return { baseUrl: `http://127.0.0.1:${s.address().port}/v1`, close: () => new Promise((done) => s.close(done)) };
}

test('an open model has a route only where its provider is configured, answers, takes the credential and serves it', async () => {
  const up = await server(200, ['openai/gpt-oss-20b']);
  const refused = await server(401, ['openai/gpt-oss-20b']);
  const gone = await server(200);
  await gone.close();
  const models = ['openai/gpt-oss-20b', 'openai/gpt-oss-120b'];
  try {
    assert.deepEqual(await routes(models, {}, [openaiCompatible]), { 'openai/gpt-oss-20b': null, 'openai/gpt-oss-120b': null });
    assert.deepEqual(await routes(models, { OPENAI_COMPATIBLE_BASE_URL: up.baseUrl }, [openaiCompatible]), { 'openai/gpt-oss-20b': 'openai-compatible/openai/gpt-oss-20b', 'openai/gpt-oss-120b': null });
    assert.deepEqual(await routes(models, { OPENAI_COMPATIBLE_BASE_URL: refused.baseUrl, OPENAI_COMPATIBLE_API_KEY: 'k' }, [openaiCompatible]), { 'openai/gpt-oss-20b': null, 'openai/gpt-oss-120b': null });
    assert.deepEqual(await routes(models, { OPENAI_COMPATIBLE_BASE_URL: gone.baseUrl }, [openaiCompatible]), { 'openai/gpt-oss-20b': null, 'openai/gpt-oss-120b': null });
    // A hosted route serves the models it maps, under its own ids, and is tried before the next route.
    const gateway = hosted('gateway', 'GATEWAY_KEY', up.baseUrl, { 'openai/gpt-oss-120b': 'openai/gpt-oss-120b-hosted' });
    assert.deepEqual(await routes(models, { GATEWAY_KEY: 'k', OPENAI_COMPATIBLE_BASE_URL: up.baseUrl }, [gateway, openaiCompatible]), { 'openai/gpt-oss-20b': 'openai-compatible/openai/gpt-oss-20b', 'openai/gpt-oss-120b': 'gateway/openai/gpt-oss-120b-hosted' });
    assert.deepEqual(await routes(models, { OPENAI_COMPATIBLE_BASE_URL: up.baseUrl }, [gateway]), { 'openai/gpt-oss-20b': null, 'openai/gpt-oss-120b': null });
  } finally {
    await up.close();
    await refused.close();
  }
});

test('an OpenCode pick takes the first available model of the grade and never a lower grade', () => {
  const grades = { opencode: { frontier: [{ model: 'a/frontier-1' }, { model: 'a/frontier-2' }], standard: [{ model: 'a/standard' }], fast: [{ model: 'a/fast' }] } };
  const reviewer = { grade: 'frontier', candidates: [], layer: 'default' };
  const asked = [];
  const only = (available) => (models) => { asked.push(...models); return Object.fromEntries(models.map((m) => [m, available[m] ?? null])); };
  const pick = (available) => pickReviewer(reviewer, 'opencode', grades, () => [], {}, only(available));
  assert.deepEqual(pick({ 'a/frontier-2': 'p/frontier-2', 'a/fast': 'p/fast' }), { agent: 'opencode', model: 'p/frontier-2' });
  assert.equal(pick({ 'a/standard': 'p/standard', 'a/fast': 'p/fast' }), undefined);
  assert.deepEqual([...new Set(asked)], ['a/frontier-1', 'a/frontier-2']);
});
