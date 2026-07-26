import { getDb } from '../db/index.js';
import { logger } from '../lib/logger.js';

/**
 * Strategy Library: almacena, clasifica y gestiona estrategias descubiertas.
 * Nunca elimina estrategias antiguas, solo las congela o marca como reemplazadas.
 */
export class StrategyLibrary {
  constructor() {
    this.db = getDb();
  }

  /**
   * Guarda una estrategia validada.
   */
  save(strategy, regime, metrics) {
    const id = crypto.createHash('sha256')
      .update(JSON.stringify({ template: strategy.template, params: strategy.params, regime }))
      .digest('hex').slice(0, 16);

    this.db.prepare(`
      INSERT OR REPLACE INTO strategies (id, params, regime, metrics, status, validated_at)
      VALUES (?, ?, ?, ?, 'validated', datetime('now'))
    `).run(id, JSON.stringify(strategy), regime, JSON.stringify(metrics));

    logger.info('Estrategia guardada en librería', { id, regime });
    return id;
  }

  /**
   * Obtiene estrategias por régimen.
   */
  getByRegime(regime) {
    return this.db.prepare(
      "SELECT * FROM strategies WHERE regime = ? AND status = 'validated' ORDER BY validated_at DESC"
    ).all(regime);
  }

  /**
   * Obtiene todas las estrategias activas (validadas, no congeladas).
   */
  getActive() {
    return this.db.prepare(
      "SELECT * FROM strategies WHERE status = 'validated' ORDER BY validated_at DESC"
    ).all();
  }

  /**
   * Congela una estrategia (deja de estar activa pero no se borra).
   */
  freeze(id, reason) {
    this.db.prepare(`
      UPDATE strategies SET status = 'frozen', frozen_at = datetime('now')
      WHERE id = ?
    `).run(id);
    logger.warn('Estrategia congelada', { id, reason });
  }

  /**
   * Marca una estrategia como reemplazada por otra.
   */
  replace(oldId, newId) {
    this.db.prepare(`
      UPDATE strategies SET status = 'replaced', replaced_by = ?
      WHERE id = ?
    `).run(newId, oldId);
    logger.info('Estrategia reemplazada', { oldId, newId });
  }

  /**
   * Clasifica por régimen de mercado automáticamente.
   */
  classify(metrics, symbol, timeframe) {
    if (!metrics) return 'unknown';

    const pf = metrics.profitFactor;
    const sharpe = metrics.sharpeRatio;
    const dd = metrics.maxDrawdownPct;
    const winRate = metrics.winRate;
    const annualizedReturn = metrics.annualizedReturn;

    // High volatility: high DD, high return potential
    if (dd > 0.20 && annualizedReturn > 0.30) return 'high_volatility';

    // Trending: good sharpe, moderate DD, positive return
    if (sharpe > 1.0 && winRate > 0.50) return 'trending';

    // Mean reverting: high win rate, moderate sharpe
    if (winRate > 0.60 && sharpe > 0.5) return 'mean_reverting';

    // Low volatility: low DD, consistent
    if (dd < 0.10 && metrics.consistency > 0.55) return 'low_volatility';

    return 'balanced';
  }

  /**
   * Obtiene estadísticas de la librería.
   */
  getStats() {
    const total = this.db.prepare('SELECT COUNT(*) as c FROM strategies').get().c;
    const validated = this.db.prepare("SELECT COUNT(*) as c FROM strategies WHERE status = 'validated'").get().c;
    const frozen = this.db.prepare("SELECT COUNT(*) as c FROM strategies WHERE status = 'frozen'").get().c;
    const byRegime = this.db.prepare(
      "SELECT regime, COUNT(*) as c FROM strategies WHERE status = 'validated' GROUP BY regime"
    ).all();

    return { total, validated, frozen, byRegime };
  }
}

export const strategyLibrary = new StrategyLibrary();
import crypto from 'node:crypto';
