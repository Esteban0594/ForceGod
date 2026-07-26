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
  for (const res of sseClients) {
    try { res.raw.write(msg); } catch { sseClients.delete(res); }
  }
}

export function addClient(req) {
  sseClients.add(req);
  req.raw.on('close', () => sseClients.delete(req));
}

export function getClientCount() {
  return sseClients.size;
}
