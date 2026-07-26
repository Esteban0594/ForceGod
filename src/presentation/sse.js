/**
 * Presentation: SSE broadcaster — EventEmitter-based, no monkey-patching.
 */

import { logger } from '../lib/logger.js';

const sseClients = new Set();

export function initSSE() {
  logger.on('log', (entry) => {
    broadcast({ type: 'log', entry });
  });
}

export function broadcast(data) {
  const msg = `data: ${JSON.stringify(data)}\n\n`;
  for (const client of sseClients) {
    try { client.raw.write(msg); } catch { sseClients.delete(client); }
  }
}

export function addClient(reply) {
  sseClients.add(reply);
  const cleanup = () => sseClients.delete(reply);
  reply.raw.on('close', cleanup);
  reply.raw.on('error', cleanup);
}

export function getClientCount() {
  return sseClients.size;
}
