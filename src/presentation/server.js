/**
 * Presentation: Server bootstrap — Fastify + static files.
 */

import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { config } from '../config/index.js';
import { logger } from '../lib/logger.js';
import { runMigrations } from '../infrastructure/migrate.js';
import { initDatabase, closeDatabase } from '../infrastructure/database.js';
import { initSSE } from './sse.js';
import apiRoutes from './api.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export async function buildServer() {
  const app = Fastify({ logger: false });

  await app.register(fastifyStatic, {
    root: path.join(__dirname, '..', '..', 'public'),
    prefix: '/',
    maxAge: '1m',
    etag: true,
    lastModified: true,
  });

  app.addHook('onRequest', async (req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
  });

  await app.register(apiRoutes, { prefix: '/api' });

  app.get('/', async (req, reply) => {
    return reply.sendFile('index.html');
  });

  app.setNotFoundHandler(async (req, reply) => {
    reply.code(404);
    return { error: 'Not found' };
  });

  app.setErrorHandler(async (err, req, reply) => {
    const status = err.statusCode && err.statusCode >= 400 && err.statusCode < 600
      ? err.statusCode : 500;
    logger.error('Request error', { url: req.url, status, msg: err.message });
    reply.code(status);
    return { error: err.message };
  });

  return app;
}

export async function start() {
  const dbType = await initDatabase();
  if (!dbType) {
    logger.error('Cannot start: no database available');
    process.exit(1);
  }

  await runMigrations();
  initSSE();

  const app = await buildServer();
  try {
    await app.listen({ host: config.host, port: config.port });
    logger.info(`TradGod Research Engine listening on http://${config.host}:${config.port}`);
  } catch (err) {
    logger.error('Could not start server', { msg: err.message });
    process.exit(1);
  }

  const shutdown = async (sig) => {
    logger.info(`Signal ${sig}, shutting down...`);
    try { await app.close(); } catch {}
    await closeDatabase();
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}
