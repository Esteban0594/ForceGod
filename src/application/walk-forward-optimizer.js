/**
 * Application: Walk-Forward Optimizer.
 * Implements proper Walk-Forward Optimization with:
 * - Rolling train/test windows
 * - Grid search on 2-3 params only
 * - Monte Carlo validation
 * - Parameter stability testing
 */

import { STRATEGY_TEMPLATES, mergeParams, getTemplateKeys } from '../domain/strategy.js';
import { runBacktest } from '../domain/backtester.js';
import { computeMetrics, computeScore } from '../domain/metrics.js';
import { queryAll } from '../infrastructure/database.js';
import { config } from '../config/index.js';
import { logger } from '../lib/logger.js';

const yield_ = () => new Promise(r => setImmediate(r));

// Walk-Forward config
const WF_TRAIN_BARS = 300;   // ~12 days on 1h
const WF_TEST_BARS = 75;     // ~3 days on 1h
const WF_STEP_BARS = 150;    // step size
const MONTE_CARLO_SIMS = 50;
const MONTE_CARLO_REMOVE_PCT = 0.2;
const MIN_TRADES = 5;

export class WalkForwardOptimizer {

  /**
   * Run Walk-Forward Optimization for one template/symbol/timeframe.
   * Returns validated candidates with WF metrics.
   */
  async optimize(templateKey, symbol, timeframe) {
    const template = STRATEGY_TEMPLATES[templateKey];
    if (!template) return [];

    const features = await this._loadFeatures(symbol, timeframe);
    if (features.length < WF_TRAIN_BARS + WF_TEST_BARS) {
      return [];
    }

    // Generate parameter grid (only 2-3 params)
    const paramGrid = this._buildParamGrid(template.params);
    if (paramGrid.length === 0) return [];

    // Walk-Forward windows
    const windows = [];
    for (let start = 0; start + WF_TRAIN_BARS + WF_TEST_BARS <= features.length; start += WF_STEP_BARS) {
      windows.push({
        train: features.slice(start, start + WF_TRAIN_BARS),
        test: features.slice(start + WF_TRAIN_BARS, start + WF_TRAIN_BARS + WF_TEST_BARS),
      });
    }

    if (windows.length === 0) return [];

    // For each parameter combination, run across all windows
    const results = [];
    let comboIdx = 0;
    for (const params of paramGrid) {
      comboIdx++;
      if (comboIdx % 5 === 0) await yield_();
      const windowResults = [];
      let totalScore = 0;
      let validWindows = 0;

      for (const window of windows) {
        // Optimize on train window
        const trainResult = runBacktest({ template: templateKey, params }, window.train);
        const trainMetrics = computeMetrics(trainResult.trades, trainResult.equity);
        if (!trainMetrics || trainMetrics.totalTrades < MIN_TRADES) continue;

        // Validate on test window (out-of-sample)
        const testResult = runBacktest({ template: templateKey, params }, window.test);
        const testMetrics = computeMetrics(testResult.trades, testResult.equity);

        if (testMetrics && testMetrics.totalTrades >= 3) {
          windowResults.push({
            params,
            trainScore: computeScore(trainMetrics),
            testScore: computeScore(testMetrics),
            testMetrics,
            trainMetrics,
          });
          totalScore += computeScore(testMetrics);
          validWindows++;
        }
      }

      if (validWindows === 0) continue;

      // Calculate WF efficiency (test / train performance)
      const avgTestScore = isFinite(totalScore / validWindows) ? totalScore / validWindows : -1000;
      const avgTrainScore = isFinite(windowResults.reduce((s, w) => s + w.trainScore, 0) / windowResults.length)
        ? windowResults.reduce((s, w) => s + w.trainScore, 0) / windowResults.length
        : -1000;
      let wfEfficiency = avgTrainScore !== 0 ? avgTestScore / avgTrainScore : 0;
      if (!isFinite(wfEfficiency)) wfEfficiency = 0;
      wfEfficiency = Math.max(-2, Math.min(5, wfEfficiency)); // clamp to reasonable range

      // Parameter stability: check if params work across windows
      const stabilityScore = this._computeStability(windowResults);

      // Monte Carlo validation on the last window
      const lastWindow = windows[windows.length - 1];
      const mcResult = await this._monteCarloValidate({ template: templateKey, params }, lastWindow.test);

      const safe = (v, min = 0.1) => {
        if (typeof v !== 'number' || !isFinite(v)) return min;
        return Math.max(min, v);
      };
      const rawScore = Math.max(0, isFinite(avgTestScore) ? avgTestScore + 100 : 0);
      const score = rawScore * safe(wfEfficiency) * safe(stabilityScore)
                  * (0.4 + 0.6 * safe(mcResult.profitProbability, 0));
      const finalScore = isFinite(score) ? score : 0;

      results.push({
        templateKey,
        params,
        avgTestScore,
        avgTrainScore,
        wfEfficiency,
        stabilityScore,
        validWindows,
        totalWindows: windows.length,
        monteCarlo: mcResult,
        score: finalScore,
      });
    }

    // Sort by combined score
    results.sort((a, b) => b.score - a.score);

    return results.slice(0, 10);
  }

  /**
   * Run Walk-Forward for all templates/symbols/timeframes.
   */
  async optimizeAll(symbols, timeframes) {
    const templates = getTemplateKeys();
    const allCandidates = [];

    for (const symbol of symbols) {
      for (const tf of timeframes) {
        for (const templateKey of templates) {
          try {
            const results = await this.optimize(templateKey, symbol, tf);
            for (const r of results) {
              allCandidates.push({ ...r, symbol, timeframe: tf });
            }
          } catch (e) {
            logger.warn(`WF error ${templateKey} ${symbol} ${tf}: ${e.message}`);
          }
        }
      }
    }

    allCandidates.sort((a, b) => b.score - a.score);
    return allCandidates;
  }

  /**
   * Build parameter grid for grid search.
   * Only 2-3 parameters, 5-8 values each.
   */
  _buildParamGrid(paramSpecs) {
    const keys = Object.keys(paramSpecs);
    if (keys.length === 0) return [{}];
    if (keys.length > 3) {
      // Only take first 3 params
      return this._buildParamGrid(Object.fromEntries(keys.slice(0, 3).map(k => [k, paramSpecs[k]])));
    }

    const grids = {};
    for (const [key, spec] of Object.entries(paramSpecs)) {
      const values = [];
      const steps = spec.type === 'int' ? Math.min(4, spec.max - spec.min + 1) : 4;
      for (let i = 0; i < steps; i++) {
        if (spec.type === 'int') {
          values.push(spec.min + Math.floor((spec.max - spec.min) * i / (steps - 1)));
        } else {
          values.push(Math.round((spec.min + (spec.max - spec.min) * i / (steps - 1)) * 1000) / 1000);
        }
      }
      grids[key] = [...new Set(values)];
    }

    // Cartesian product
    return this._cartesianProduct(grids);
  }

  _cartesianProduct(obj) {
    const keys = Object.keys(obj);
    if (keys.length === 0) return [{}];

    const result = [];
    const first = keys[0];
    const rest = this._cartesianProduct(Object.fromEntries(keys.slice(1).map(k => [k, obj[k]])));

    for (const val of obj[first]) {
      for (const combo of rest) {
        result.push({ [first]: val, ...combo });
      }
    }
    return result;
  }

  /**
   * Monte Carlo validation: remove random trades and re-evaluate.
   */
  async _monteCarloValidate(strategy, testFeatures) {
    const result = runBacktest(strategy, testFeatures);
    const metrics = computeMetrics(result.trades, result.equity);
    if (!metrics || metrics.totalTrades < MIN_TRADES) {
      return { profitProbability: 0, avgScore: 0, simulations: 0 };
    }

    let profitable = 0;
    let totalScore = 0;

    for (let sim = 0; sim < MONTE_CARLO_SIMS; sim++) {
      if (sim % 10 === 0) await yield_();
      const shuffled = [...result.trades].sort(() => Math.random() - 0.5);
      const keepCount = Math.max(MIN_TRADES, Math.floor(shuffled.length * (1 - MONTE_CARLO_REMOVE_PCT)));
      const subset = shuffled.slice(0, keepCount);

      // Rebuild equity curve
      let eq = 10000;
      const eqCurve = [eq];
      for (const t of subset) {
        eq += t.pnl;
        eqCurve.push(eq);
      }

      const mcMetrics = computeMetrics(subset, eqCurve);
      if (mcMetrics) {
        const score = computeScore(mcMetrics);
        totalScore += score;
        if (score > 0) profitable++;
      }
    }

    return {
      profitProbability: profitable / MONTE_CARLO_SIMS,
      avgScore: totalScore / MONTE_CARLO_SIMS,
      simulations: MONTE_CARLO_SIMS,
    };
  }

  /**
   * Compute parameter stability across windows.
   * High score = parameters work consistently.
   */
  _computeStability(windowResults) {
    if (windowResults.length < 2) return 0.5;

    const testScores = windowResults.map(w => w.testScore);
    const mean = testScores.reduce((a, b) => a + b, 0) / testScores.length;
    const variance = testScores.reduce((s, v) => s + (v - mean) ** 2, 0) / testScores.length;
    const cv = mean !== 0 ? Math.sqrt(variance) / Math.abs(mean) : 1;

    // Lower CV = more stable = higher score
    if (cv < 0.1) return 1.0;
    if (cv < 0.2) return 0.8;
    if (cv < 0.3) return 0.6;
    if (cv < 0.5) return 0.4;
    return 0.2;
  }

  /**
   * Load features from DB.
   */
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
}

export const walkForwardOptimizer = new WalkForwardOptimizer();
