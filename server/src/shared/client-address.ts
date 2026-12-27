import type { FastifyRequest } from "fastify";

// The server listens on loopback only, so request.ip is always the local proxy.
// nginx replaces X-Real-IP with the address of the actual client.
export const clientAddress = (request: FastifyRequest) =>
  String(request.headers["x-real-ip"] || request.ip).slice(0, 64);

export const accountOrAddress = (request: FastifyRequest) =>
  request.principal?.id ?? clientAddress(request);
