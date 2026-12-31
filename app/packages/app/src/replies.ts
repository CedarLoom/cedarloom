import { classifyShapeRefusal, type Code, type Finding, type Refusal, RepoReads } from '@cedarloom/core';
import type { Opened } from '@cedarloom/use-cases';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import type { Kept } from './last-answer.ts';

// A command that is not installed is no fault of the request; one that failed is a fault of the command; a config change the
// loader refuses, in a scope the feature may not use, of a feature the config lacks, or a value longer than a setting takes,
// conflicts with the config.
const STATUS: Partial<Record<Code, number>> = {
  'api.internal': 500,
  'command.missing': 503,
  'plugin.missing': 503,
  'folder.not-a-clone': 409,
  'host.unknown': 409,
  'agent.missing': 503,
  'repository.unknown': 404,
  'config.feature': 409,
  'config.refused': 409,
  'config.scope': 409,
  'artifact.unknown': 404,
  'run.unknown': 404,
  'run.streams-busy': 429,
  'extension.unknown': 404,
  'project.clone-unknown': 404,
  'rule-text.unknown': 404,
  'history.not-found': 404,
  'history.not-revertable': 409,
  'extension.unapproved': 409,
  'extension.off': 409,
  'extension.action-unknown': 404,
  'extension.action-size': 409,
  'extension.action-long': 409,
  'extension.action-short': 409,
  'extension.action-unconfirmed': 403,
  'extension.grant-unknown': 404,
  'extension.run-unknown': 404,
  'extension.run-not-asking': 409,
  'extension.runs-busy': 409,
  'kaizen.running': 409,
  'bench.running': 409,
  'bench.not-running': 409,
  'bench.use-changed': 409,
  'bench.use-partial': 409,
  'extension.setting-unknown': 404,
  'extension.not-installed': 404,
  'extension.installed': 409,
  'extension.confirm-id': 409,
  'extension.id-mismatch': 409,
  'extension.commit-changed': 409,
  'setting.unknown': 409,
  'setting.size': 409,
  'flow.unknown': 404,
  'flow.conflict': 409,
  'flow.invalid': 409,
  'flow.size': 413,
  'trigger.unknown': 404,
  'trigger.refused': 409,
};

// Whether a value carries findings, as a read that went on past a refusal does.
const withFindings = (value: unknown): value is { findings: Finding[] } =>
  typeof value === 'object' && value !== null && Array.isArray((value as { findings?: unknown }).findings);

const WithReads = z.object({ reads: RepoReads });

// The age in seconds of the oldest data of a value whose `reads` say when each repository's was read, else 0.
const dataAge = (value: unknown): number => {
  const { data } = WithReads.safeParse(value);
  return Math.max(0, ...(data?.reads ?? []).map(({ at }) => Math.floor((Date.now() - Date.parse(at)) / 1000)));
};

/**
 * The replies of the routes over the cedarloom command; a shape refusal, a route's own or one a value carries as a finding, is
 * classified by the version of the command that printed it.
 */
export const replies = (version: string) => {
  const named = (refusal: Refusal): Refusal => classifyShapeRefusal(refusal, version);
  const refuse = (reply: FastifyReply, refusal: Refusal): FastifyReply =>
    reply.code(STATUS[refusal.code] ?? 502).send(named(refusal));
  const namedFindings = <T>(value: T): T =>
    withFindings(value)
      ? {
          ...value,
          findings: value.findings.map((f) => ({ ...named({ code: f.code, params: f.params }), severity: f.severity })),
        }
      : value;
  // The value a read or command gave, or its refusal; a command's value is what it printed.
  const answer = <T>(reply: FastifyReply, done: Opened<T>) =>
    done.ok ? namedFindings(done.value) : refuse(reply, done.refusal);
  const output = (reply: FastifyReply, done: Opened<string>) =>
    done.ok ? { output: done.value } : refuse(reply, done.refusal);
  // An answer the server keeps carries its age in seconds, that of its oldest data where it names when each was read, when the read after it failed, that refusal as URI-encoded JSON, and
  // whether a newer one is being read.
  const kept = <T>(reply: FastifyReply, { answer: done, age, failure, reading }: Kept<T>) => {
    if (age !== null) reply.header('age', String(Math.max(age, done.ok ? dataAge(done.value) : 0)));
    if (failure !== null) reply.header('cedarloom-failure', encodeURIComponent(JSON.stringify(named(failure))));
    if (reading) reply.header('cedarloom-reading', '1');
    return answer(reply, done);
  };
  return { refuse, answer, output, kept };
};
