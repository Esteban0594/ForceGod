/**
 * Presentation: API routes — REST + SSE endpoints.
 */

import { queryOne, queryAll } from '../infrastructure/database.js';
import { collector } from '../application/collector.js';
import { featureBuilder } from '../application/feature-builder.js';
import { researchEngine } from '../application/research-engine.js';
import { validator } from '../application/validator.js';
import { strategyManager } from '../application/strategy-manager.js';
import { tradingEngine } from '../application/trading-engine.js';
import { config } from '../config/index.js';
import { logger } from '../lib/logger.js';
import { broadcast, addClient } from './sse.js';
import fs from 'node:fs';
import os from 'node:os';

let researchStatus = {
  running: false,
  startedAt: null,
  progress: '',
  results: null,
  evaluations: 0,
  candidatesFound: 0,
  bestScore: 0,
  logs: [],
};

export default async function apiRoutes(app) {

  // SSE endpoint
  app.get('/stream', async (req, reply) => {
    reply.hijack();
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-store',
      'Connection': 'keep-alive',
      'Access-Control-Allow-Origin': '*',
      'X-Accel-Buffering': 'no',
    });
    reply.raw.write(`data: ${JSON.stringify({ type: 'connected', ts: new Date().toISOString() })}\n\n`);
    reply.raw.flushHeaders();
    addClient(reply);
  });

  // Health
  app.get('/health', async () => {
    let dbOk = false;
    try { await queryOne('SELECT 1 as ok'); dbOk = true; } catch {}
    return { status: dbOk ? 'ok' : 'degraded', db: dbOk, ts: new Date().toISOString() };
  });

  // Current config (masked secrets)
  app.get('/config', async () => {
    return {
      testnet: config.bybitTestnet,
      hasApiKey: !!config.bybitApiKey,
      symbols: config.symbols,
      timeframes: config.collectTimeframes,
      lookbackMonths: config.collectLookbackMonths,
    };
  });

  // System status
  app.get('/system/status', async () => {
    const mem = process.memoryUsage();
    return {
      cpu: os.loadavg(),
      memory: {
        total: os.totalmem(),
        free: os.freemem(),
        used: os.totalmem() - os.freemem(),
        nodeHeap: mem.heapUsed,
        nodeRss: mem.rss,
      },
      uptime: process.uptime(),
      workers: os.cpus().length,
      nodeVersion: process.version,
    };
  });

  // Collector status
  app.get('/collector/status', async () => {
    const symbols = {};
    for (const symbol of config.symbols) {
      const ohlcv = await queryOne('SELECT COUNT(*) as c FROM ohlcv WHERE symbol = $1', [symbol]);
      const features = await queryOne('SELECT COUNT(*) as c FROM features WHERE symbol = $1', [symbol]);
      const funding = await queryOne('SELECT COUNT(*) as c FROM funding WHERE symbol = $1', [symbol]);
      symbols[symbol] = {
        ohlcvCount: ohlcv?.c || 0,
        featureCount: features?.c || 0,
        fundingCount: funding?.c || 0,
      };
    }
    return { symbols };
  });

  // Trigger collection
  app.post('/collector/run', async () => {
    if (researchStatus.running) return { error: 'research already running' };
    researchStatus.running = true;
    broadcast({ type: 'status', status: 'collecting' });
    try {
      await collector.collectAll();
      broadcast({ type: 'status', status: 'collection_done' });
      return { status: 'collection complete' };
    } catch (err) {
      return { error: err.message };
    } finally {
      researchStatus.running = false;
    }
  });

  // Build features
  app.post('/features/build', async (req) => {
    const { symbol, timeframe } = req.body || {};
    if (symbol && timeframe) {
      const count = await featureBuilder.build(symbol, timeframe);
      return { status: 'features built', symbol, timeframe, count };
    }
    let total = 0;
    for (const s of config.symbols) {
      for (const tf of config.collectTimeframes) {
        total += await featureBuilder.build(s, tf);
      }
    }
    return { status: 'features built', total };
  });

  // Research status
  app.get('/research/status', async () => researchStatus);

  // Run research
  app.post('/research/run', async () => {
    if (researchStatus.running) return { error: 'research already running' };
    researchStatus.running = true;
    researchStatus.startedAt = new Date().toISOString();
    researchStatus.progress = 'running';
    researchStatus.results = null;
    researchStatus.evaluations = 0;
    researchStatus.candidatesFound = 0;
    researchStatus.bestScore = 0;
    broadcast({ type: 'status', status: 'research_start' });

    try {
      const results = await researchEngine.run();
      researchStatus.results = {
        total: results.length,
        top10: results.slice(0, 10).map(r => ({
          template: r.template,
          symbol: r.symbol,
          timeframe: r.timeframe,
          score: r.score,
          profitFactor: r.metrics?.profitFactor,
          sharpe: r.metrics?.sharpeRatio,
          winRate: r.metrics?.winRate,
          maxDrawdown: r.metrics?.maxDrawdownPct,
        })),
      };
      researchStatus.progress = 'done';
      researchStatus.candidatesFound = results.length;
      broadcast({ type: 'status', status: 'research_done', total: results.length });
      return { status: 'research complete', total: results.length };
    } catch (err) {
      researchStatus.progress = 'error';
      broadcast({ type: 'status', status: 'error', msg: err.message });
      return { error: err.message };
    } finally {
      researchStatus.running = false;
    }
  });

  // Validate
  app.post('/research/validate', async (req, reply) => {
    const { strategyId } = req.body || {};
    if (!strategyId) { reply.code(400); return { error: 'strategyId required' }; }

    const row = await queryOne('SELECT * FROM strategies WHERE id = $1', [strategyId]);
    if (!row) { reply.code(404); return { error: 'strategy not found' }; }

    const strategy = {
      template: row.template,
      params: typeof row.params === 'string' ? JSON.parse(row.params) : row.params,
    };
    const result = await validator.validate(strategy, row.symbol, row.timeframe);
    return result;
  });

  // Strategies
  app.get('/strategies', async (req) => {
    const limit = Number(req.query.limit) || 100;
    return strategyManager.getAll(limit);
  });

  app.get('/strategies/active', async () => {
    return strategyManager.getActive();
  });

  app.get('/strategies/regime/:regime', async (req) => {
    return strategyManager.getByRegime(req.params.regime);
  });

  // Library stats
  app.get('/library/stats', async () => {
    return strategyManager.getStats();
  });

  // Meta check
  app.post('/meta/check', async () => {
    await strategyManager.checkAll();
    return { status: 'meta check complete' };
  });

  // ==================== TRADING ENDPOINTS ====================

  // Trading status
  app.get('/trading/status', async () => {
    return tradingEngine.getStats();
  });

  // Start full pipeline (collect→features→research→validate→trade)
  app.post('/trading/start', async (req) => {
    const { symbols, timeframes } = req.body || {};
    return tradingEngine.startPipeline({ symbols, timeframes });
  });

  // Stop trading
  app.post('/trading/stop', async () => {
    return tradingEngine.stop();
  });

  // Get balance
  app.get('/trading/balance', async () => {
    try {
      const wallet = await tradingEngine.rest.getWalletBalance();
      return wallet;
    } catch (err) {
      return { error: err.message };
    }
  });

  // Get positions
  app.get('/trading/positions', async () => {
    try {
      const positions = await tradingEngine.rest.getPositionInfo();
      return positions;
    } catch (err) {
      return { error: err.message };
    }
  });

  // Get open orders
  app.get('/trading/orders', async () => {
    try {
      const orders = await tradingEngine.rest.getOpenOrders();
      return orders;
    } catch (err) {
      return { error: err.message };
    }
  });

  // Save API key
  app.post('/config/apikey', async (req) => {
    const { apiKey, apiSecret, testnet } = req.body || {};
    if (!apiKey || !apiSecret) {
      return { error: 'apiKey and apiSecret required' };
    }

    // Update .env file
    const envPath = '.env';
    let envContent = '';
    try {
      envContent = fs.readFileSync(envPath, 'utf-8');
    } catch {
      envContent = '';
    }

    // Update or add keys
    const updateEnv = (key, value) => {
      const regex = new RegExp(`^${key}=.*$`, 'm');
      if (envContent.match(regex)) {
        envContent = envContent.replace(regex, `${key}=${value}`);
      } else {
        envContent += `\n${key}=${value}`;
      }
    };

    updateEnv('BYBIT_API_KEY', apiKey);
    updateEnv('BYBIT_API_SECRET', apiSecret);
    updateEnv('BYBIT_TESTNET', testnet ? 'true' : 'false');

    fs.writeFileSync(envPath, envContent.trim());

    // Update runtime config
    config.bybitApiKey = apiKey;
    config.bybitApiSecret = apiSecret;
    config.bybitTestnet = !!testnet;
    if (testnet) {
      config.bybitBaseUrl = 'https://api-testnet.bybit.com';
      config.bybitWsUrl = 'wss://stream-testnet.bybit.com/v5/public/linear';
    } else {
      config.bybitBaseUrl = 'https://api.bybit.com';
      config.bybitWsUrl = 'wss://stream.bybit.com/v5/public/linear';
    }

    // Update rest client
    tradingEngine.rest.apiKey = apiKey;
    tradingEngine.rest.apiSecret = apiSecret;
    tradingEngine.rest.base = config.bybitBaseUrl;

    logger.info('API key saved', { testnet: !!testnet });
    return { status: 'saved', testnet: !!testnet };
  });

  // Test API connection
  app.post('/config/test-connection', async (req) => {
    // Accept empty body
    const result = await tradingEngine.rest.testConnection();
    return result;
  });
}
