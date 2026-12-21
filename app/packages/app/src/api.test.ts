import { onTestFinished, describe, expect, it } from 'vitest';
import { idleMachine } from './idle-machine.ts';
import { buildServer } from './server.ts';
import { Session } from './session.ts';

const HOST = '127.0.0.1:0';

describe('reads', () => {
  it('answers GET /api/doctor with the report and its findings', async () => {
    let count = 0;
    const session = new Session({ now: () => 0, nonce: () => `secret-${count++}` });
    const project = { node: '26.13.0', required: '>=26' };
    const app = await buildServer({ session, log: () => undefined, project, machine: idleMachine, ui: '' });
    onTestFinished(() => app.close());
    await app.inject({ method: 'POST', url: '/api/session', headers: { host: HOST }, payload: { token: 'secret-0' } });
    const reply = await app.inject({
      method: 'GET',
      url: '/api/doctor',
      headers: { host: HOST, cookie: 'cedarloom_session_0=secret-1' },
    });
    expect([reply.statusCode, reply.json()]).toEqual([200, { checks: [{ id: 'node', status: 'pass' }], findings: [] }]);
  });
});
