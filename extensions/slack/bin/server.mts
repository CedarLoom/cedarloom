#!/usr/bin/env node
// Pure CLI entrypoint for the loopback HTTP Slack interaction listener.
import { defaultCliRunner, sanitizeOutput } from '../lib/bridge.mts';
import { createSlackServer, loadApprovedSettings } from '../lib/server.mts';
import { MIN_SIGNING_SECRET_LENGTH } from '../lib/verify.mts';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost']);
const liveSecrets: string[] = [];

try {
  const settings = loadApprovedSettings(process.env);
  const signingSecret = Object.hasOwn(process.env, settings.signingSecretEnv) ? (process.env[settings.signingSecretEnv] ?? '') : '';
  if (signingSecret) liveSecrets.push(signingSecret);
  if (signingSecret.length < MIN_SIGNING_SECRET_LENGTH) {
    throw new Error(`Missing or weak Slack signing secret in ${settings.signingSecretEnv} (at least ${MIN_SIGNING_SECRET_LENGTH} chars required).`);
  }
  const rawPort = process.env['CEDARLOOM_SLACK_PORT'] ?? '8787';
  if (!/^\d{1,5}$/.test(rawPort)) throw new Error('CEDARLOOM_SLACK_PORT must be an integer between 1 and 65535.');
  const port = Number(rawPort);
  if (port < 1 || port > 65535) throw new Error('CEDARLOOM_SLACK_PORT must be between 1 and 65535.');
  const host = process.env['CEDARLOOM_SLACK_HOST'] ?? '127.0.0.1';
  if (!LOOPBACK_HOSTS.has(host) && process.env['CEDARLOOM_SLACK_ALLOW_NON_LOOPBACK'] !== '1') {
    throw new Error('Refusing non-loopback host; bind to 127.0.0.1 or set CEDARLOOM_SLACK_ALLOW_NON_LOOPBACK=1.');
  }
  const server = createSlackServer({
    settings,
    signingSecret,
    runCli: defaultCliRunner('cedarloom', process.env, settings),
  });
  server.on('error', (error) => {
    process.stderr.write(`${sanitizeOutput(error.message, 'Slack listener error.', liveSecrets)}\n`);
    process.exit(1);
  });
  server.listen(port, host, () => {
    const addr = server.address();
    const boundPort = typeof addr === 'object' && addr ? addr.port : port;
    const formattedHost = host.includes(':') ? `[${host}]` : host;
    process.stdout.write(`CedarLoom Slack interaction listener on http://${formattedHost}:${boundPort}/slack/interactions\n`);
  });
} catch (error) {
  const msg = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${sanitizeOutput(msg, 'Slack listener failed to start.', liveSecrets)}\n`);
  process.exit(1);
}
