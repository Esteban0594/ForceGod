import { getDb } from '../db/index.js';
import { collector } from '../collector/index.js';
import { wsClient } from '../collector/bybit-ws.js';
import { featureBuilder } from '../features/index.js';
import { researchEngine } from '../engine/index.js';
import { validator } from '../validation/index.js';
import { strategyLibrary } from '../library/index.js';
import { metaManager } from '../meta/index.js';
import { getTemplateKeys } from '../strategies/templates.js';
import { config } from '../config/index.js';
import { logger } from '../lib/logger.js';

let researchStatus = {
  running: false,
  startedAt: null,
  progress: '',
  results: null,
  currentTemplate: null,
  currentSymbol: null,
  currentTf: null,
  evaluations: 0,
  totalEvaluations: 0,
  candidatesFound: 0,
  bestScore: 0,
  logs: [],
};

// SSE clients
const sseClients = new Set();

function broadcastSSE(data) {
  const msg = `data: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    try { res.raw.write(msg); } catch { sseClients.delete(res); }
  }
}

// Hook into logger to stream logs
const origLog = logger.info.bind(logger);
logger.info = (msg, meta) => {
  origLog(msg, meta);
  const entry = { ts: new Date().toISOString(), level: 'info', msg, ...meta };
  researchStatus.logs.push(entry);
  if (researchStatus.logs.length > 500) researchStatus.logs.shift();
  broadcastSSE({ type: 'log', entry });
};

export default async function apiRoutes(app) {

  // SSE endpoint for live updates
  app.get('/stream', async (req, reply) => {
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'Access-Control-Allow-Origin': '*',
    });
    reply.raw.write(`data: ${JSON.stringify({ type: 'connected', ts: new Date().toISOString() })}\n\n`);
    sseClients.add(req);
    req.raw.on('close', () => sseClients.delete(req));
    return reply;
  });

  // Health
  app.get('/health', async () => {
    let dbOk = false;
    try { getDb().prepare('SELECT 1').get(); dbOk = true; } catch {}
    return { status: dbOk ? 'ok' : 'degraded', db: dbOk, ts: new Date().toISOString() };
  });

  // Collector status
  app.get('/collector/status', async () => {
    const db = getDb();
    const symbols = {};
    for (const symbol of config.symbols) {
      const ohlcvCount = db.prepare('SELECT COUNT(*) as c FROM ohlcv WHERE symbol = ?').get(symbol).c;
      const featureCount = db.prepare('SELECT COUNT(*) as c FROM features WHERE symbol = ?').get(symbol).c;
      const fundingCount = db.prepare('SELECT COUNT(*) as c FROM funding WHERE symbol = ?').get(symbol).c;
      const oiCount = db.prepare('SELECT COUNT(*) as c FROM open_interest WHERE symbol = ?').get(symbol).c;
      const liqCount = db.prepare('SELECT COUNT(*) as c FROM liquidations WHERE symbol = ?').get(symbol).c;
      symbols[symbol] = { ohlcvCount, featureCount, fundingCount, oiCount, liqCount };
    }
    return { symbols, wsConnected: wsClient.connected };
  });

  // Trigger full collection
  app.post('/collector/run', async () => {
    if (researchStatus.running) return { error: 'ya hay una investigación corriendo' };
    researchStatus.running = true;
    researchStatus.startedAt = new Date().toISOString();
    researchStatus.progress = 'collecting data';
    broadcastSSE({ type: 'status', status: 'collecting' });
    try {
      await collector.collectAll();
      broadcastSSE({ type: 'status', status: 'collection_done' });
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
      const count = featureBuilder.build(symbol, timeframe);
      return { status: 'features built', symbol, timeframe, count };
    }
    const symbols = config.symbols;
    const timeframes = config.collectTimeframes;
    let total = 0;
    for (const s of symbols) {
      for (const tf of timeframes) {
        total += featureBuilder.build(s, tf);
      }
    }
    return { status: 'features built', total };
  });

  // Research status
  app.get('/research/status', async () => researchStatus);

  // Run research
  app.post('/research/run', async () => {
    if (researchStatus.running) return { error: 'ya hay una investigación corriendo' };
    researchStatus.running = true;
    researchStatus.startedAt = new Date().toISOString();
    researchStatus.progress = 'running';
    researchStatus.results = null;
    researchStatus.evaluations = 0;
    researchStatus.candidatesFound = 0;
    researchStatus.bestScore = 0;
    broadcastSSE({ type: 'status', status: 'research_start' });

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
      broadcastSSE({ type: 'status', status: 'research_done', total: results.length });
      return { status: 'research complete', total: results.length };
    } catch (err) {
      researchStatus.progress = 'error';
      broadcastSSE({ type: 'status', status: 'error', msg: err.message });
      return { error: err.message };
    } finally {
      researchStatus.running = false;
    }
  });

  // Validate a strategy
  app.post('/research/validate', async (req, reply) => {
    const { strategyId } = req.body || {};
    if (!strategyId) { reply.code(400); return { error: 'strategyId requerido' }; }

    const row = getDb().prepare('SELECT * FROM strategies WHERE id = ?').get(strategyId);
    if (!row) { reply.code(404); return { error: 'estrategia no encontrada' }; }

    const strategy = JSON.parse(row.params);
    const result = await validator.validate(strategy, 'BTCUSDT', '1h');
    return result;
  });

  // Get strategies
  app.get('/strategies', async () => {
    return getDb().prepare('SELECT * FROM strategies ORDER BY created_at DESC LIMIT 100').all();
  });

  app.get('/strategies/active', async () => {
    return strategyLibrary.getActive();
  });

  app.get('/strategies/regime/:regime', async (req) => {
    return strategyLibrary.getByRegime(req.params.regime);
  });

  // Library stats
  app.get('/library/stats', async () => {
    return strategyLibrary.getStats();
  });

  // Meta manager control
  app.post('/meta/check', async () => {
    await metaManager.checkAll();
    return { status: 'meta check complete' };
  });

  // WS sync
  app.post('/ws/start', async () => {
    wsClient.connect();
    return { status: 'ws started' };
  });

  app.post('/ws/stop', async () => {
    wsClient.disconnect();
    return { status: 'ws stopped' };
  });
}
