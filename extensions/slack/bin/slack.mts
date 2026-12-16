#!/usr/bin/env node
// Entrypoint for `cedarloom ext run slack status` and the host-service `post-steps` command.
import { defaultCliRunner, postOwnerSteps, sanitizeOutput, statusView } from '../lib/bridge.mts';
import { loadApprovedSettings } from '../lib/server.mts';
import { isObject, own } from '../lib/verify.mts';

const MAX_STDIN_BYTES = 64 * 1024;
const liveSecrets: string[] = [];

function writeJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

function readBoundedStdin(): Promise<string> {
  if (process.stdin.isTTY) return Promise.resolve('');
  return new Promise((resolveStdin, rejectStdin) => {
    const chunks: Buffer[] = [];
    let bytes = 0;
    process.stdin.on('data', (chunk: Buffer | string) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
      bytes += buf.length;
      if (bytes > MAX_STDIN_BYTES) {
        process.stdin.destroy();
        rejectStdin(new Error('stdin exceeds 64 KiB limit'));
        return;
      }
      chunks.push(buf);
    });
    process.stdin.on('end', () => resolveStdin(Buffer.concat(chunks).toString('utf8')));
    process.stdin.on('error', () => rejectStdin(new Error('failed to read stdin')));
  });
}

function parseInputJson(raw: string): Record<string, unknown> {
  if (!raw.trim()) return {};
  const parsed: unknown = JSON.parse(raw);
  if (!isObject(parsed)) throw new Error('stdin settings must be a JSON object');
  return parsed;
}

async function main(): Promise<number> {
  const command = process.argv[2] ?? '';

  if (command === 'status') {
    const input = parseInputJson(await readBoundedStdin());
    const channel = own(input, 'channel');
    const ownerSlackUserId = own(input, 'owner-slack-user-id');
    const teamId = own(input, 'team-id');
    const botTokenEnv = own(input, 'bot-token-env');
    const signingSecretEnv = own(input, 'signing-secret-env');
    writeJson(
      statusView({
        ...(typeof channel === 'string' ? { channel } : {}),
        ...(typeof ownerSlackUserId === 'string' ? { ownerSlackUserId } : {}),
        ...(typeof teamId === 'string' ? { teamId } : {}),
        ...(typeof botTokenEnv === 'string' ? { botTokenEnv } : {}),
        ...(typeof signingSecretEnv === 'string' ? { signingSecretEnv } : {}),
      }),
    );
    return 0;
  }

  if (command === 'post-steps') {
    const settings = loadApprovedSettings(process.env);
    const botToken = Object.hasOwn(process.env, settings.botTokenEnv) ? (process.env[settings.botTokenEnv] ?? '') : '';
    if (botToken) liveSecrets.push(botToken);
    const runCli = defaultCliRunner('cedarloom', process.env, settings);
    const result = await postOwnerSteps({ settings, botToken, runCli });
    writeJson(result);
    return result.errors.length > 0 ? 1 : 0;
  }

  process.stderr.write('usage: slack.mts <status|post-steps>\n');
  return 2;
}

try {
  process.exitCode = await main();
} catch (error) {
  const msg = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${sanitizeOutput(msg, 'Slack extension command failed.', liveSecrets)}\n`);
  process.exitCode = 1;
}
