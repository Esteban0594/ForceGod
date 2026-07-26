/**
 * Application: StrategyManager — combines Library + MetaManager.
 * Stores, classifies, monitors, and replaces strategies.
 */

import crypto from 'node:crypto';
import { query, queryOne, queryAll, now } from '../infrastructure/database.js';
import { computeScore } from '../domain/metrics.js';
import { classifyRegime } from '../domain/strategy.js';
import { config } from '../config/index.js';
import { logger } from '../lib/logger.js';

export class StrategyManager {
  constructor() {
    this.checkInterval = config.metaCheckIntervalMs;
    this.degradationThreshold = config.metaDegradationThreshold;
    this.timer = null;
  }

  // ==================== LIBRARY ====================

  async save(strategy, metrics, symbol, timeframe) {
    const id = crypto.createHash('sha256')
      .update(JSON.stringify({
        template: strategy.template,
        params: strategy.params,
        symbol,
        timeframe,
      }))
      .digest('hex').slice(0, 16);

    const regime = classifyRegime(metrics);
    const score = computeScore(metrics);

    await query(
      `INSERT INTO strategies (id, template, symbol, timeframe, params, regime, metrics, score, status, validated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'validated', ${now()})
       ON CONFLICT (id) DO UPDATE SET
         params = EXCLUDED.params,
         metrics = EXCLUDED.metrics,
         score = EXCLUDED.score,
         status = 'validated',
         validated_at = ${now()}`,
      [id, strategy.template, symbol, timeframe, JSON.stringify(strategy.params),
       regime, JSON.stringify(metrics), score]
    );

    logger.info('Strategy saved to library', { id, regime, score });
    return id;
  }

  async getByRegime(regime) {
    return queryAll(
      "SELECT * FROM strategies WHERE regime = $1 AND status = 'validated' ORDER BY score DESC",
      [regime]
    );
  }

  async getActive() {
    return queryAll(
      "SELECT * FROM strategies WHERE status = 'validated' ORDER BY score DESC"
    );
  }

  async getAll(limit = 100) {
    return queryAll(
      'SELECT * FROM strategies ORDER BY created_at DESC LIMIT $1',
      [limit]
    );
  }

  async freeze(id, reason) {
    await query(
      `UPDATE strategies SET status = 'frozen', frozen_at = ${now()} WHERE id = $1`,
      [id]
    );
    logger.warn('Strategy frozen', { id, reason });
  }

  async replace(oldId, newId) {
    await query(
      "UPDATE strategies SET status = 'replaced', replaced_by = $1 WHERE id = $2",
      [newId, oldId]
    );
    logger.info('Strategy replaced', { oldId, newId });
  }

  async getStats() {
    const total = await queryOne('SELECT COUNT(*) as c FROM strategies');
    const validated = await queryOne("SELECT COUNT(*) as c FROM strategies WHERE status = 'validated'");
    const frozen = await queryOne("SELECT COUNT(*) as c FROM strategies WHERE status = 'frozen'");
    const byRegime = await queryAll(
      "SELECT regime, COUNT(*) as c FROM strategies WHERE status = 'validated' GROUP BY regime"
    );
    return {
      total: total?.c || 0,
      validated: validated?.c || 0,
      frozen: frozen?.c || 0,
      byRegime,
    };
  }

  // ==================== META MANAGER ====================

  start() {
    logger.info('MetaManager started', { intervalMs: this.checkInterval });
    this.timer = setInterval(() => this.checkAll(), this.checkInterval);
  }

  stop() {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
  }

  async checkAll() {
    const active = await this.getActive();
    logger.info(`MetaManager: checking ${active.length} active strategies`);

    for (const row of active) {
      await this.checkStrategy(row);
    }
  }

  async checkStrategy(row) {
    const strategy = {
      template: row.template,
      params: typeof row.params === 'string' ? JSON.parse(row.params) : row.params,
    };
    const metrics = typeof row.metrics === 'string' ? JSON.parse(row.metrics) : row.metrics;
    const id = row.id;

    const recent = await this._recentPerformance(strategy, row.symbol, row.timeframe);
    if (!recent) return;

    const pfDrop = metrics.profitFactor !== 0
      ? (metrics.profitFactor - recent.profitFactor) / metrics.profitFactor
      : 0;
    const sharpeDrop = metrics.sharpeRatio !== 0
      ? (metrics.sharpeRatio - recent.sharpeRatio) / metrics.sharpeRatio
      : 0;
    const ddIncrease = metrics.maxDrawdownPct !== 0
      ? (recent.maxDrawdownPct - metrics.maxDrawdownPct) / metrics.maxDrawdownPct
      : 0;

    const degraded = pfDrop > this.degradationThreshold ||
                     sharpeDrop > this.degradationThreshold ||
                     ddIncrease > this.degradationThreshold * 2;

    if (degraded) {
      logger.warn('Strategy degradation detected', {
        id,
        pfDrop: Math.round(pfDrop * 100) / 100,
        sharpeDrop: Math.round(sharpeDrop * 100) / 100,
        ddIncrease: Math.round(ddIncrease * 100) / 100,
      });

      await this.freeze(id, `degradation: PF drop ${Math.round(pfDrop * 100)}%`);
      await this._requestReplacement(strategy, row);
    }
  }

  async _recentPerformance(strategy, symbol, timeframe) {
    try {
      const { researchEngine } = await import('./research-engine.js');
      return await researchEngine.evaluate(strategy, symbol || 'BTCUSDT', timeframe || '1h');
    } catch (err) {
      logger.error('Error re-evaluating strategy', { msg: err.message });
      return null;
    }
  }

  async _requestReplacement(frozenStrategy, frozenRow) {
    logger.info('Requesting replacement', { frozenId: frozenRow.id, regime: frozenRow.regime });

    const candidates = await this.getByRegime(frozenRow.regime);
    if (candidates.length > 0) {
      const best = candidates[0];
      const bestMetrics = typeof best.metrics === 'string' ? JSON.parse(best.metrics) : best.metrics;
      const frozenMetrics = typeof frozenRow.metrics === 'string' ? JSON.parse(frozenRow.metrics) : frozenRow.metrics;

      if (this._isSuperior(bestMetrics, frozenMetrics)) {
        await this.replace(frozenRow.id, best.id);
        logger.info('Replaced by existing strategy', { oldId: frozenRow.id, newId: best.id });
        return;
      }
    }

    logger.info('No statistically superior replacement. New research pending.');
  }

  _isSuperior(newMetrics, oldMetrics) {
    if (!newMetrics || !oldMetrics) return false;
    const newScore = newMetrics.profitFactor * 10 + newMetrics.sharpeRatio * 5 - newMetrics.maxDrawdownPct * 50;
    const oldScore = oldMetrics.profitFactor * 10 + oldMetrics.sharpeRatio * 5 - oldMetrics.maxDrawdownPct * 50;
    return newScore > oldScore * 1.1;
  }
}

export const strategyManager = new StrategyManager();
