/**
 * Application: Trading Engine — full pipeline + bruteforce execution.
 * Pipeline: collect → features → research → validate → trade
 */

import { BybitRest } from '../infrastructure/collectors/bybit-rest.js';
import { query, queryOne, queryAll, now } from '../infrastructure/database.js';
import { runBacktest } from '../domain/backtester.js';
import { computeMetrics, computeScore } from '../domain/metrics.js';
import { getTemplateKeys, STRATEGY_TEMPLATES, classifyRegime } from '../domain/strategy.js';
import { config } from '../config/index.js';
import { logger } from '../lib/logger.js';
import { broadcast } from '../presentation/sse.js';
import crypto from 'node:crypto';

function term(msg, level = 'info') {
  const entry = { ts: new Date().toISOString(), level, msg };
  broadcast({ type: 'terminal', entry });
  if (level === 'error') logger.error(msg);
  else if (level === 'warn') logger.warn(msg);
  else logger.info(msg);
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

export class TradingEngine {
  constructor() {
    this.rest = new BybitRest();
    this.running = false;
    this.stopRequested = false;
    this.currentStrategy = null;
    this.position = null;
    this.pipeline = null;
    this.stats = {
      totalTrades: 0, wins: 0, losses: 0, totalPnl: 0,
      strategiesTested: 0, bestStrategy: null, bestScore: 0,
    };
  }

  getStats() {
    return {
      running: this.running,
      stopRequested: this.stopRequested,
      pipeline: this.pipeline,
      stats: this.stats,
      currentStrategy: this.currentStrategy,
      position: this.position,
    };
  }

  // ==================== FULL PIPELINE ====================

  async startPipeline(options = {}) {
    if (this.running) return { error: 'Already running' };

    const test = await this.rest.testConnection();
    if (!test.connected || !test.auth) {
      return { error: 'API not connected', details: test };
    }

    this.running = true;
    this.stopRequested = false;
    this.stats = { totalTrades: 0, wins: 0, losses: 0, totalPnl: 0, strategiesTested: 0, bestStrategy: null, bestScore: 0 };
    this.pipeline = { phase: 'starting', progress: 0, detail: '' };

    broadcast({ type: 'trading', status: 'pipeline_started' });

    this._runPipeline(options).catch(err => {
      term(`Pipeline failed: ${err.message}`, 'error');
      broadcast({ type: 'trading', status: 'pipeline_error', msg: err.message });
    });

    return { status: 'started' };
  }

  async stop() {
    this.stopRequested = true;
    term('Stop requested — finishing current step...', 'warn');
    broadcast({ type: 'trading', status: 'stopping' });
    if (this.position) {
      try { await this._closePosition(); } catch {}
    }
    return { status: 'stopping' };
  }

  async _runPipeline(opts) {
    const startTime = Date.now();
    const symbols = opts.symbols || config.symbols;
    const timeframes = opts.timeframes || config.collectTimeframes;

    try {
      // ===== PHASE 1: COLLECT =====
      this.pipeline = { phase: 'collect', progress: 0, detail: 'Starting data collection...' };
      term('═══════════════════════════════════════════════════', 'info');
      term('  TRADGOD PIPELINE — START', 'info');
      term('═══════════════════════════════════════════════════', 'info');
      term(`Symbols: ${symbols.join(', ')}`, 'info');
      term(`Timeframes: ${timeframes.join(', ')}`, 'info');
      term('', 'info');
      term('▶ PHASE 1/5: COLLECTING DATA', 'info');

      const { collector } = await import('./collector.js');
      const startTs = Math.floor(Date.now() / 1000) - (config.collectLookbackMonths * 30 * 86400);
      let collectStep = 0;
      const collectTotal = symbols.length * timeframes.length;

      for (const symbol of symbols) {
        for (const tf of timeframes) {
          if (this.stopRequested) break;
          collectStep++;
          const pct = Math.floor(collectStep / collectTotal * 100);
          this.pipeline = { phase: 'collect', progress: pct, detail: `${symbol} ${tf} (${collectStep}/${collectTotal})` };
          term(`  [${pct}%] Collecting ${symbol} ${tf}...`, 'info');
          try {
            const candles = await this.rest.getKlines(symbol, tf, 200);
            if (candles.length > 0) {
              const { bulkInsert } = await import('../infrastructure/database.js');
              const rows = candles.map(c => [c.ts, symbol, tf, c.open, c.high, c.low, c.close, c.volume]);
              await bulkInsert('ohlcv', ['ts', 'symbol', 'timeframe', 'open', 'high', 'low', 'close', 'volume'], rows);
              term(`    ✓ ${candles.length} candles`, 'info');
            }
          } catch (e) {
            term(`    ✗ ${e.message}`, 'warn');
          }
          await sleep(100);
        }
        if (this.stopRequested) break;
      }
      term(`  ✓ Collection complete`, 'info');
      term('', 'info');

      if (this.stopRequested) { await this._finish('stopped'); return; }

      // ===== PHASE 2: FEATURES =====
      this.pipeline = { phase: 'features', progress: 0, detail: 'Building features...' };
      term('▶ PHASE 2/5: BUILDING FEATURES', 'info');
      const { featureBuilder } = await import('./feature-builder.js');
      let featStep = 0;
      const featTotal = symbols.length * timeframes.length;

      for (const symbol of symbols) {
        for (const tf of timeframes) {
          if (this.stopRequested) break;
          featStep++;
          const pct = Math.floor(featStep / featTotal * 100);
          this.pipeline = { phase: 'features', progress: pct, detail: `${symbol} ${tf} (${featStep}/${featTotal})` };
          term(`  [${pct}%] Building ${symbol} ${tf}...`, 'info');
          try {
            const count = await featureBuilder.build(symbol, tf);
            term(`    ✓ ${count} features`, 'info');
          } catch (e) {
            term(`    ✗ ${e.message}`, 'warn');
          }
        }
        if (this.stopRequested) break;
      }
      term(`  ✓ Features complete`, 'info');
      term('', 'info');

      if (this.stopRequested) { await this._finish('stopped'); return; }

      // ===== PHASE 3: RESEARCH =====
      this.pipeline = { phase: 'research', progress: 0, detail: 'Optimizing strategies...' };
      term('▶ PHASE 3/5: RESEARCHING STRATEGIES', 'info');
      const { researchEngine } = await import('./research-engine.js');
      const templates = getTemplateKeys();
      let resStep = 0;
      const resTotal = symbols.length * timeframes.length * templates.length;
      let candidates = [];

      for (const symbol of symbols) {
        for (const tf of timeframes) {
          if (this.stopRequested) break;
          const featureCount = await queryOne('SELECT COUNT(*) as c FROM features WHERE symbol = $1 AND timeframe = $2', [symbol, tf]);
          if ((featureCount?.c || 0) < 100) {
            term(`  ⚠ Skipping ${symbol} ${tf}: only ${featureCount?.c || 0} bars`, 'warn');
            resStep += templates.length;
            continue;
          }

          for (const templateKey of templates) {
            if (this.stopRequested) break;
            resStep++;
            const pct = Math.floor(resStep / resTotal * 100);
            this.pipeline = { phase: 'research', progress: pct, detail: `${templateKey} ${symbol} ${tf} (${resStep}/${resTotal})` };
            try {
              const { optimizer } = await import('./optimizer.js');
              const results = await optimizer.optimize(templateKey, symbol, tf);
              if (results.length > 0) {
                term(`  [${pct}%] ${templateKey} ${symbol}: ${results.length} candidates (best: ${results[0].score.toFixed(2)})`, 'info');
                for (const r of results) {
                  candidates.push({ template: templateKey, params: r.params, metrics: r.metrics, score: r.score, symbol, timeframe: tf });
                }
              } else {
                term(`  [${pct}%] ${templateKey} ${symbol}: no candidates`, 'info');
              }
            } catch (e) {
              term(`  [${pct}%] ${templateKey} ${symbol}: ${e.message}`, 'warn');
            }
          }
        }
        if (this.stopRequested) break;
      }

      candidates.sort((a, b) => b.score - a.score);
      term(`  ✓ Found ${candidates.length} candidates`, 'info');
      term('', 'info');

      if (this.stopRequested) { await this._finish('stopped'); return; }

      // ===== PHASE 4: VALIDATE =====
      this.pipeline = { phase: 'validate', progress: 0, detail: 'Validating strategies...' };
      term('▶ PHASE 4/5: VALIDATING STRATEGIES', 'info');
      const { validator } = await import('./validator.js');
      const validated = [];
      const validateTotal = Math.min(10, candidates.length);

      for (let i = 0; i < validateTotal; i++) {
        if (this.stopRequested) break;
        const c = candidates[i];
        const pct = Math.floor((i + 1) / validateTotal * 100);
        this.pipeline = { phase: 'validate', progress: pct, detail: `${c.template} ${c.symbol} (${i + 1}/${validateTotal})` };
        term(`  [${pct}%] Validating ${c.template} ${c.symbol} ${c.timeframe} (score: ${c.score.toFixed(2)})...`, 'info');
        try {
          const result = await validator.validate({ template: c.template, params: c.params }, c.symbol, c.timeframe);
          if (result.passed) {
            validated.push(c);
            term(`    ✓ PASSED — PF: ${c.metrics?.profitFactor?.toFixed(2)} Sharpe: ${c.metrics?.sharpeRatio?.toFixed(2)}`, 'info');
            // Save to DB
            const id = crypto.randomUUID();
            await query(
              `INSERT INTO strategies (id, template, symbol, timeframe, params, metrics, score, status, created_at)
               VALUES ($1, $2, $3, $4, $5, $6, $7, 'validated', ${now()})
               ON CONFLICT DO NOTHING`,
              [id, c.template, c.symbol, c.timeframe, JSON.stringify(c.params), JSON.stringify(c.metrics), c.score]
            );
          } else {
            term(`    ✗ FAILED: ${result.reason || 'metrics too weak'}`, 'warn');
          }
        } catch (e) {
          term(`    ✗ ${e.message}`, 'warn');
        }
      }
      term(`  ✓ ${validated.length}/${validateTotal} strategies validated`, 'info');
      term('', 'info');

      if (this.stopRequested) { await this._finish('stopped'); return; }

      // ===== PHASE 5: TRADE =====
      this.pipeline = { phase: 'trade', progress: 0, detail: 'Starting trading...' };
      term('▶ PHASE 5/5: EXECUTING TRADES', 'info');

      if (validated.length === 0) {
        term('  ⚠ No validated strategies — running backtests only', 'warn');
        for (const c of candidates.slice(0, 5)) {
          if (this.stopRequested) break;
          term(`  Testing ${c.template} ${c.symbol} in backtest...`, 'info');
          const features = await this._getLatestFeatures(c.symbol, c.timeframe);
          if (features.length >= 50) {
            const result = runBacktest(c, features);
            const metrics = computeMetrics(result.trades, result.equity);
            term(`    PF: ${metrics.profitFactor?.toFixed(2)} | Sharpe: ${metrics.sharpeRatio?.toFixed(2)} | WinRate: ${(metrics.winRate * 100).toFixed(1)}%`, 'info');
            this.stats.strategiesTested++;
          }
        }
      } else {
        // Execute best strategy
        const best = validated[0];
        term(`  Best strategy: ${best.template} ${best.symbol} ${best.timeframe} (score: ${best.score.toFixed(2)})`, 'info');

        const wallet = await this.rest.getWalletBalance();
        const balance = Number(wallet[0]?.totalEquity || 0);
        term(`  Account balance: $${balance.toFixed(2)}`, 'info');
        broadcast({ type: 'trading', balance });

        if (balance > 10) {
          await this._executeTrade(best, best.metrics, balance);
        } else {
          term('  ⚠ Insufficient balance for trading (min $10)', 'warn');
        }

        // Monitor
        term('  Monitoring position (TP: 1% | SL: 0.5% | Max: 1h)...', 'info');
        this._monitorPosition(best);
      }

      const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
      term('', 'info');
      term('═══════════════════════════════════════════════════', 'info');
      term(`  PIPELINE COMPLETE — ${elapsed}s`, 'info');
      term(`  Strategies tested: ${this.stats.strategiesTested}`, 'info');
      term(`  Trades: ${this.stats.totalTrades} | Wins: ${this.stats.wins} | Losses: ${this.stats.losses}`, 'info');
      term(`  PnL: $${this.stats.totalPnl.toFixed(2)}`, 'info');
      term('═══════════════════════════════════════════════════', 'info');

      broadcast({ type: 'trading', status: 'pipeline_complete', stats: this.stats });
      await this._finish('complete');

      // Auto-restart after 5 seconds if not stopped
      if (!this.stopRequested) {
        term('  Auto-restarting in 5 seconds...', 'info');
        await sleep(5000);
        if (!this.stopRequested) {
          term('  Restarting pipeline...', 'info');
          this.running = true;
          this.stats = { totalTrades: 0, wins: 0, losses: 0, totalPnl: 0, strategiesTested: 0, bestStrategy: null, bestScore: 0 };
          broadcast({ type: 'trading', status: 'pipeline_started' });
          this._runPipeline(opts).catch(err => {
            term(`Pipeline failed: ${err.message}`, 'error');
            broadcast({ type: 'trading', status: 'pipeline_error', msg: err.message });
          });
        }
      }

    } catch (err) {
      term(`Pipeline error: ${err.message}`, 'error');
      broadcast({ type: 'trading', status: 'pipeline_error', msg: err.message });
      await this._finish('error');
    }
  }

  async _finish(status) {
    this.running = false;
    this.pipeline = { phase: 'done', progress: 100, detail: status };
    this.currentStrategy = null;
  }

  async _getLatestFeatures(symbol, timeframe) {
    const rows = await queryAll(
      `SELECT ts, payload FROM features WHERE symbol = $1 AND timeframe = $2 ORDER BY ts DESC LIMIT 200`,
      [symbol, timeframe]
    );
    return rows.reverse().map(r => {
      const p = typeof r.payload === 'string' ? JSON.parse(r.payload) : r.payload;
      p.ts = Number(r.ts);
      return p;
    });
  }

  async _executeTrade(strategy, metrics, balance) {
    try {
      const riskAmount = balance * 0.02;
      const atrVal = 50;
      const stopDistance = atrVal * (strategy.params?.stopAtrMult || 2);
      const qty = Math.max(0.001, (riskAmount / stopDistance).toFixed(3));

      const ticker = await this.rest.getTicker(strategy.symbol);
      if (!ticker) return;
      const price = Number(ticker.lastPrice);
      if (!price || price <= 0) return;

      const side = (metrics?.totalReturn || 0) > 0 ? 'Buy' : 'Sell';

      try { await this.rest.setLeverage(strategy.symbol, 5); } catch {}

      const order = await this.rest.placeOrder({
        symbol: strategy.symbol, side, orderType: 'Market', qty: String(qty),
      });

      this.position = {
        symbol: strategy.symbol, side, entryPrice: price, qty,
        strategy: strategy.template, entryTime: new Date().toISOString(), orderId: order.orderId,
      };
      this.stats.totalTrades++;

      term(`  ✓ TRADE: ${side} ${qty} ${strategy.symbol} @ $${price} (${strategy.template})`, 'info');
      broadcast({ type: 'trading', trade: this.position, stats: this.stats });
    } catch (err) {
      term(`  ✗ Trade failed: ${err.message}`, 'error');
    }
  }

  async _monitorPosition(strategy) {
    if (!this.position) return;
    const maxHoldTime = 3600_000;
    const entryTime = Date.now();

    const monitor = async () => {
      if (!this.position || this.stopRequested) return;
      try {
        const ticker = await this.rest.getTicker(this.position.symbol);
        if (!ticker) { setTimeout(monitor, 10000); return; }
        const currentPrice = Number(ticker.lastPrice);
        const pnl = this.position.side === 'Buy'
          ? (currentPrice - this.position.entryPrice) / this.position.entryPrice
          : (this.position.entryPrice - currentPrice) / this.position.entryPrice;

        if (pnl >= 0.01 || pnl <= -0.005 || Date.now() - entryTime > maxHoldTime) {
          await this._closePosition(pnl);
          return;
        }
        setTimeout(monitor, 10000);
      } catch { setTimeout(monitor, 10000); }
    };
    setTimeout(monitor, 10000);
  }

  async _closePosition(pnl = 0) {
    if (!this.position) return;
    try {
      const closeSide = this.position.side === 'Buy' ? 'Sell' : 'Buy';
      await this.rest.placeOrder({ symbol: this.position.symbol, side: closeSide, orderType: 'Market', qty: String(this.position.qty) });
      const pnlAmount = pnl * this.position.entryPrice * this.position.qty;
      if (pnl > 0) this.stats.wins++; else this.stats.losses++;
      this.stats.totalPnl += pnlAmount;
      term(`  Position closed: ${(pnl * 100).toFixed(2)}% ($${pnlAmount.toFixed(2)})`, pnl > 0 ? 'info' : 'warn');
      broadcast({ type: 'trading', position_closed: { ...this.position, pnl: pnlAmount, pnlPct: pnl * 100 }, stats: this.stats });
      this.position = null;
    } catch (err) {
      term(`  Close error: ${err.message}`, 'error');
    }
  }
}

export const tradingEngine = new TradingEngine();
