import { getDb } from '../db/index.js';
import { strategyLibrary } from '../library/index.js';
import { validator } from '../validation/index.js';
import { researchEngine } from '../engine/index.js';
import { computeMetrics } from '../engine/metrics.js';
import { config } from '../config/index.js';
import { logger } from '../lib/logger.js';

/**
 * Meta Manager: supervisa estrategias activas.
 * Detecta degradación y reemplaza solo por evidencia estadística.
 */
export class MetaManager {
  constructor() {
    this.db = getDb();
    this.checkInterval = config.metaCheckIntervalMs;
    this.degradationThreshold = config.metaDegradationThreshold;
    this.timer = null;
  }

  /**
   * Inicia supervisión periódica.
   */
  start() {
    logger.info('MetaManager iniciado', { intervalMs: this.checkInterval });
    this.timer = setInterval(() => this.checkAll(), this.checkInterval);
  }

  stop() {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
  }

  /**
   * Verifica todas las estrategias activas.
   */
  async checkAll() {
    const active = strategyLibrary.getActive();
    logger.info(`MetaManager: verificando ${active.length} estrategias activas`);

    for (const row of active) {
      await this.checkStrategy(row);
    }
  }

  /**
   * Verifica una estrategia individual.
   */
  async checkStrategy(row) {
    const strategy = JSON.parse(row.params);
    const metrics = JSON.parse(row.metrics);
    const id = row.id;

    // Re-evaluar sobre datos recientes
    const recent = await this._recentPerformance(strategy, metrics);
    if (!recent) return;

    // Detectar degradación
    const pfDrop = (metrics.profitFactor - recent.profitFactor) / metrics.profitFactor;
    const sharpeDrop = (metrics.sharpeRatio - recent.sharpeRatio) / metrics.sharpeRatio;
    const ddIncrease = (recent.maxDrawdownPct - metrics.maxDrawdownPct) / metrics.maxDrawdownPct;

    const degraded = pfDrop > this.degradationThreshold ||
                     sharpeDrop > this.degradationThreshold ||
                     ddIncrease > this.degradationThreshold * 2;

    if (degraded) {
      logger.warn('Estrategia degradada detectada', {
        id,
        pfDrop: Math.round(pfDrop * 100) / 100,
        sharpeDrop: Math.round(sharpeDrop * 100) / 100,
        ddIncrease: Math.round(ddIncrease * 100) / 100,
      });

      // Congelar
      strategyLibrary.freeze(id, `degradación: PF drop ${Math.round(pfDrop * 100)}%`);

      // Solicitar nueva investigación
      await this._requestReplacement(strategy, row);
    }
  }

  /**
   * Re-evalúa la estrategia sobre datos recientes (último mes).
   */
  async _recentPerformance(strategy, originalMetrics) {
    try {
      const result = await researchEngine.evaluate(strategy, 'BTCUSDT', '1h');
      return result.metrics;
    } catch (err) {
      logger.error('Error re-evaluando estrategia', { err: err.message });
      return null;
    }
  }

  /**
   * Solicita reemplazo de una estrategia degradada.
   */
  async _requestReplacement(frozenStrategy, frozenRow) {
    logger.info('Solicitando reemplazo', { frozenId: frozenRow.id, regime: frozenRow.regime });

    // Buscar estrategias existentes del mismo régimen
    const candidates = strategyLibrary.getByRegime(frozenRow.regime);
    if (candidates.length > 0) {
      const best = candidates[0]; // ya ordenado por fecha
      const bestMetrics = JSON.parse(best.metrics);
      const frozenMetrics = JSON.parse(frozenRow.metrics);

      // Comparar evidencia estadística
      if (this._isSuperior(bestMetrics, frozenMetrics)) {
        strategyLibrary.replace(frozenRow.id, best.id);
        logger.info('Reemplazada por estrategia existente', { oldId: frozenRow.id, newId: best.id });
        return;
      }
    }

    // No hay reemplazo adecuado: solicitar nueva investigación
    logger.info('No hay reemplazo estadísticamente superior. Nueva investigación pendiente.');
    // Aquí se podría encolar un job de investigación
  }

  /**
   * Determina si una estrategia es estadísticamente superior a otra.
   */
  _isSuperior(newMetrics, oldMetrics) {
    if (!newMetrics || !oldMetrics) return false;
    const newScore = newMetrics.profitFactor * 10 + newMetrics.sharpeRatio * 5 - newMetrics.maxDrawdownPct * 50;
    const oldScore = oldMetrics.profitFactor * 10 + oldMetrics.sharpeRatio * 5 - oldMetrics.maxDrawdownPct * 50;
    return newScore > oldScore * 1.1; // al menos 10% mejor
  }
}

export const metaManager = new MetaManager();
