/**
 * Application: ResearchEngine — orchestrates the full research pipeline.
 * Collects data → builds features → optimizes → validates → stores.
 */

import { query, queryOne, queryAll, insertReturning, now } from '../infrastructure/database.js';
import { walkForwardOptimizer } from './walk-forward-optimizer.js';
import { runBacktest } from '../domain/backtester.js';
import { computeMetrics, computeScore } from '../domain/metrics.js';
import { getTemplateKeys, classifyRegime } from '../domain/strategy.js';
import { config } from '../config/index.js';
import { logger } from '../lib/logger.js';
import crypto from 'node:crypto';

export class ResearchEngine {
  constructor() {
    this.templates = getTemplateKeys();
  }

  async run(symbols = config.symbols, timeframes = config.collectTimeframes) {
    const runId = await this._startRun(symbols);
    const candidates = [];

    for (const symbol of symbols) {
      for (const timeframe of timeframes) {
        logger.info(`=== Researching ${symbol} ${timeframe} ===`);

        const featureCount = await queryOne(
          'SELECT COUNT(*) as c FROM features WHERE symbol = $1 AND timeframe = $2',
          [symbol, timeframe]
        );

        if ((featureCount?.c || 0) < 600) {
          logger.warn(`  Skipping ${symbol} ${timeframe}: only ${featureCount?.c || 0} bars (need 600+)`);
          continue;
        }

        for (const templateKey of this.templates) {
          try {
            const results = await walkForwardOptimizer.optimize(templateKey, symbol, timeframe);
            for (const r of results) {
              candidates.push({
                template: templateKey,
                params: r.params,
                score: r.score,
                wfEfficiency: r.wfEfficiency,
                stabilityScore: r.stabilityScore,
                monteCarlo: r.monteCarlo,
                symbol,
                timeframe,
              });
            }
          } catch (err) {
            logger.warn(`  Error in ${templateKey} ${symbol} ${timeframe}: ${err.message}`);
          }
        }
      }
    }

    candidates.sort((a, b) => b.score - a.score);

    const topN = Math.min(50, candidates.length);
    for (let i = 0; i < topN; i++) {
      await this._saveCandidate(candidates[i]);
    }

    await this._endRun(runId, candidates.length, topN);
    logger.info(`Research complete: ${candidates.length} candidates, ${topN} saved`);

    return candidates;
  }

  async evaluate(strategy, symbol, timeframe) {
    const features = await this._loadFeatures(symbol, timeframe);
    const result = runBacktest(strategy, features);
    const metrics = computeMetrics(result.trades, result.equity);
    return { trades: result.trades, equity: result.equity, metrics, score: computeScore(metrics) };
  }

  async _loadFeatures(symbol, timeframe) {
    const rows = await queryAll(
      `SELECT ts, payload FROM features WHERE symbol = $1 AND timeframe = $2 ORDER BY ts ASC`,
      [symbol, timeframe]
    );
    return rows.map(r => {
      const p = typeof r.payload === 'string' ? JSON.parse(r.payload) : r.payload;
      p.ts = Number(r.ts);
      return p;
    });
  }

  async _startRun(symbols) {
    return insertReturning(
      'INSERT INTO research_runs (symbols) VALUES ($1)',
      [JSON.stringify(symbols)]
    );
  }

  async _endRun(runId, total, validated) {
    await query(
      `UPDATE research_runs SET ended_at = ${now()},
       total_strategies = $1, validated_strategies = $2
       WHERE id = $3`,
      [total, validated, runId]
    );
  }

  async _saveCandidate(candidate) {
    const id = crypto.createHash('sha256')
      .update(JSON.stringify({
        template: candidate.template,
        params: candidate.params,
        symbol: candidate.symbol,
        timeframe: candidate.timeframe,
      }))
      .digest('hex').slice(0, 16);

    const metadata = {
      wfEfficiency: candidate.wfEfficiency,
      stabilityScore: candidate.stabilityScore,
      monteCarlo: candidate.monteCarlo,
    };

    await query(
      `INSERT INTO strategies (id, template, symbol, timeframe, params, regime, metrics, score, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'candidate')
       ON CONFLICT (id) DO UPDATE SET
         params = EXCLUDED.params,
         metrics = EXCLUDED.metrics,
         score = EXCLUDED.score`,
      [
        id,
        candidate.template,
        candidate.symbol,
        candidate.timeframe,
        JSON.stringify(candidate.params),
        'unknown',
        JSON.stringify(metadata),
        candidate.score,
      ]
    );
  }
}

export const researchEngine = new ResearchEngine();
