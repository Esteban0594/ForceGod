import { optimizer } from './optimizer.js';
import { backtester } from './backtester.js';
import { computeMetrics, computeScore } from './metrics.js';
import { strategyGenerator } from '../strategies/index.js';
import { getTemplateKeys } from '../strategies/templates.js';
import { logger } from '../lib/logger.js';
import { getDb } from '../db/index.js';
import { config } from '../config/index.js';
import crypto from 'node:crypto';

/**
 * ResearchEngine: orquesta todo el proceso de investigación.
 * 1. Optimiza cada template para cada símbolo/timeframe
 * 2. Evalúa métricas
 * 3. Filtra candidatos
 * 4. Devuelve los mejores
 */
export class ResearchEngine {
  constructor() {
    this.db = getDb();
    this.templates = getTemplateKeys();
  }

  /**
   * Ejecuta investigación completa para todos los símbolos y templates.
   * @param {string[]} symbols
   * @param {string[]} timeframes
   * @returns {Promise<Array>} estrategias candidatas con métricas
   */
  async run(symbols = config.symbols, timeframes = config.collectTimeframes) {
    const runId = this._startRun(symbols);
    const candidates = [];

    for (const symbol of symbols) {
      for (const timeframe of timeframes) {
        logger.info(`=== Investigando ${symbol} ${timeframe} ===`);

        // Verificar que hay features
        const featureCount = this.db.prepare(
          'SELECT COUNT(*) as c FROM features WHERE symbol = ? AND timeframe = ?'
        ).get(symbol, timeframe)?.c || 0;

        if (featureCount < 100) {
          logger.warn(`  Saltando ${symbol} ${timeframe}: solo ${featureCount} barras`);
          continue;
        }

        for (const templateKey of this.templates) {
          try {
            const results = await optimizer.optimize(templateKey, symbol, timeframe);
            for (const r of results) {
              candidates.push({
                template: templateKey,
                params: r.params,
                metrics: r.metrics,
                score: r.score,
                symbol,
                timeframe,
              });
            }
          } catch (err) {
            logger.warn(`  Error en ${templateKey} ${symbol} ${timeframe}: ${err.message}`);
          }
        }
      }
    }

    // Ordenar por score
    candidates.sort((a, b) => b.score - a.score);

    // Guardar top N en DB
    const topN = Math.min(50, candidates.length);
    for (let i = 0; i < topN; i++) {
      this._saveCandidate(candidates[i]);
    }

    this._endRun(runId, candidates.length, topN);
    logger.info(`Investigación completa: ${candidates.length} candidatas, ${topN} guardadas`);

    return candidates;
  }

  /**
   * Re-evalúa una estrategia específica.
   */
  async evaluate(strategy, symbol, timeframe) {
    const result = backtester.run(strategy, symbol, timeframe);
    const metrics = computeMetrics(result.trades, result.equity);
    return { trades: result.trades, equity: result.equity, metrics, score: computeScore(metrics) };
  }

  _startRun(symbols) {
    const stmt = this.db.prepare(`
      INSERT INTO research_runs (symbols) VALUES (?)
    `);
    const info = stmt.run(JSON.stringify(symbols));
    return info.lastInsertRowid;
  }

  _endRun(runId, total, validated) {
    this.db.prepare(`
      UPDATE research_runs SET ended_at = datetime('now'),
      total_strategies = ?, validated_strategies = ?
      WHERE id = ?
    `).run(total, validated, runId);
  }

  _saveCandidate(candidate) {
    const id = crypto.createHash('sha256')
      .update(JSON.stringify({ template: candidate.template, params: candidate.params, symbol: candidate.symbol, timeframe: candidate.timeframe }))
      .digest('hex').slice(0, 16);

    this.db.prepare(`
      INSERT OR REPLACE INTO strategies (id, params, regime, metrics, status, created_at)
      VALUES (?, ?, ?, ?, 'candidate', datetime('now'))
    `).run(
      id,
      JSON.stringify({ template: candidate.template, params: candidate.params }),
      this._classifyRegime(candidate),
      JSON.stringify(candidate.metrics),
    );
  }

  _classifyRegime(candidate) {
    const m = candidate.metrics;
    if (!m) return 'unknown';
    if (m.maxDrawdownPct > 0.25) return 'high_volatility';
    if (m.winRate > 0.6) return 'trending';
    if (m.winRate < 0.4) return 'mean_reverting';
    return 'balanced';
  }
}

export const researchEngine = new ResearchEngine();
