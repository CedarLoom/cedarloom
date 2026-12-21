import { ArtifactQuery } from '@cedarloom/core';
import { type ArtifactType, runArtifact } from '@cedarloom/use-cases';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ERRORS } from './api.ts';
import { replies } from './replies.ts';
import type { Machine } from './route-context.ts';

// The content type of each checked artifact type: never one a browser runs, as a worker wrote the bytes.
const CONTENT_TYPES: Record<ArtifactType, string> = {
  png: 'image/png',
  webp: 'image/webp',
  text: 'text/plain; charset=utf-8',
  download: 'application/octet-stream',
};

const BYTES = z
  .string()
  .meta({ description: 'The bytes of the artifact, as the run recorded them.', format: 'binary' });

/**
 * GET /api/artifact?run&id: an artifact a run recorded, as `cedarloom run artifact` read it, with the content type its
 * name and first bytes allow: a checked PNG or WebP image, UTF-8 text as plain text, anything else as an attachment.
 */
export const artifactRoutes = (app: FastifyInstance, { exec, execBytes, version }: Machine): void => {
  const { refuse } = replies(version);
  const content = Object.fromEntries(Object.values(CONTENT_TYPES).map((type) => [type, { schema: BYTES }]));
  const schema = { querystring: ArtifactQuery, response: { 200: { content }, ...ERRORS } };
  // Bytes go out as they are, so the route is typed by its query alone; the schema still checks the query.
  app.get<{ Querystring: ArtifactQuery }>('/api/artifact', { schema }, async ({ query }, reply) => {
    const read = await runArtifact(exec, execBytes, query);
    if (!read.ok) return refuse(reply, read.refusal);
    const { name, type, bytes } = read.value;
    if (type === 'download')
      reply.header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
    return reply.header('content-type', CONTENT_TYPES[type]).send(bytes);
  });
};
