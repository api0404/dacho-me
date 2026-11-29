import type { FastifyContentTypeParser } from "fastify";
// Upload services consume bounded streams with backpressure, without body buffering.
export const streamParser: FastifyContentTypeParser = (
  _request,
  payload,
  done,
) => done(null, payload);
