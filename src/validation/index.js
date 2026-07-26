import { backtester } from '../engine/backtester.js';
import { computeMetrics, computeScore } from '../engine/metrics.js';
import { getDb } from '../db/index.js';
import { config } from '../config/index.js';
import { logger } from '../lib/logger.js';

/**
 * Validador estadístico: verifica que una estrategia sea robusta.
 * Pruebas: WalkForward, OOS, MonteCarlo, StressTest.
 */
export class Validator {
  constructor() {
    this.db = getDb();
    this.minTrades = config.validationMinTrades;
    this.walkForwardFolds = config.validationWalkForwardFolds;
    this.oosFraction = config.validationOosFraction;
    this.mcSims = config.validationMonteCarloSims;
    this.mcPValue = config.validationMonteCarloPValue;
    this.maxDrawdown = config.validationMaxDrawdown;
    this.minProfitFactor = config.validationMinProfitFactor;
    this.minSharpe = config.validationMinSharpe;
    this.stressShocks = config.validationStressTestShocks;
  }

  /**
   * Valida una estrategia completa.
   * @returns {{passed: boolean, results: Object, reason: string}}
   */
  async validate(strategy, symbol, timeframe) {
    const features = backtester._loadFeatures(symbol, timeframe);
    if (features.length < 200) {
      return { passed: false, reason: 'datos insuficientes', results: {} };
    }

    const results = {};

    // 1. Backtest completo (in-sample)
    const fullResult = backtester.run(strategy, symbol, timeframe, features);
    results.inSample = computeMetrics(fullResult.trades, fullResult.equity);
    if (!results.inSample) {
      return { passed: false, reason: 'backtest falló', results };
    }

    // Basic thresholds
    if (results.inSample.totalTrades < this.minTrades) {
      return { passed: false, reason: `pocas operaciones (${results.inSample.totalTrades})`, results };
    }
    if (results.inSample.profitFactor < this.minProfitFactor) {
      return { passed: false, reason: `profit factor bajo (${results.inSample.profitFactor})`, results };
    }
    if (results.inSample.maxDrawdownPct > this.maxDrawdown) {
      return { passed: false, reason: `drawdown excesivo (${results.inSample.maxDrawdownPct})`, results };
    }
    if (results.inSample.sharpeRatio < this.minSharpe) {
      return { passed: false, reason: `sharpe bajo (${results.inSample.sharpeRatio})`, results };
    }

    // 2. Walk-Forward
    results.walkForward = this._walkForward(strategy, symbol, timeframe, features);
    if (!results.walkForward.passed) {
      return { passed: false, reason: `walk-forward falló: ${results.walkForward.reason}`, results };
    }

    // 3. Out-of-Sample
    results.oos = this._outOfSample(strategy, symbol, timeframe, features);
    if (!results.oos.passed) {
      return { passed: false, reason: `out-of-sample falló: ${results.oos.reason}`, results };
    }

    // 4. Monte Carlo
    results.monteCarlo = this._monteCarlo(fullResult.trades);
    if (!results.monteCarlo.passed) {
      return { passed: false, reason: `monte carlo falló: p=${results.monteCarlo.pValue}`, results };
    }

    // 5. Stress Test
    results.stressTest = this._stressTest(strategy, symbol, timeframe, features);
    if (!results.stressTest.passed) {
      return { passed: false, reason: `stress test falló: ${results.stressTest.reason}`, results };
    }

    return { passed: true, reason: 'validada', results };
  }

  /**
   * Walk-Forward: divide los datos en N folds, optimiza en fold i, testea en fold i+1.
   */
  _walkForward(strategy, symbol, timeframe, features) {
    const n = features.length;
    const foldSize = Math.floor(n / (this.walkForwardFolds + 1));
    const foldMetrics = [];

    for (let i = 0; i < this.walkForwardFolds; i++) {
      const testStart = (i + 1) * foldSize;
      const testEnd = Math.min((i + 2) * foldSize, n);
      const testFeatures = features.slice(testStart, testEnd);

      if (testFeatures.length < 50) continue;

      const result = backtester.run(strategy, symbol, timeframe, testFeatures);
      const metrics = computeMetrics(result.trades, result.equity);
      if (metrics) foldMetrics.push(metrics);
    }

    if (foldMetrics.length === 0) {
      return { passed: false, reason: 'no folds válidos' };
    }

    // Check consistency across folds
    const pfValues = foldMetrics.map(m => m.profitFactor).filter(pf => isFinite(pf));
    const meanPf = pfValues.reduce((a, b) => a + b, 0) / pfValues.length;
    const minPf = Math.min(...pfValues);
    const positiveFolds = foldMetrics.filter(m => m.totalReturn > 0).length;

    if (positiveFolds < Math.ceil(this.walkForwardFolds * 0.6)) {
      return { passed: false, reason: `solo ${positiveFolds}/${this.walkForwardFolds} folds positivos`, meanPf, minPf };
    }

    return { passed: true, meanPf, minPf, positiveFolds, foldMetrics };
  }

  /**
   * Out-of-Sample: última porción de datos no vista durante optimización.
   */
  _outOfSample(strategy, symbol, timeframe, features) {
    const splitIdx = Math.floor(features.length * (1 - this.oosFraction));
    const testFeatures = features.slice(splitIdx);

    if (testFeatures.length < 50) {
      return { passed: false, reason: 'datos OOS insuficientes' };
    }

    const result = backtester.run(strategy, symbol, timeframe, testFeatures);
    const metrics = computeMetrics(result.trades, result.equity);

    if (!metrics) {
      return { passed: false, reason: 'backtest OOS falló' };
    }

    if (metrics.totalReturn <= 0) {
      return { passed: false, reason: `retorno OOS negativo (${metrics.totalReturn})`, metrics };
    }

    if (metrics.maxDrawdownPct > this.maxDrawdown * 1.2) {
      return { passed: false, reason: `drawdown OOS excesivo (${metrics.maxDrawdownPct})`, metrics };
    }

    return { passed: true, metrics };
  }

  /**
   * Monte Carlo: permuta trades aleatoriamente para verificar que el resultado no es suerte.
   */
  _monteCarlo(trades) {
    if (trades.length < 10) {
      return { passed: false, reason: 'muy pocos trades para MC', pValue: 1 };
    }

    const pnls = trades.map(t => t.pnl);
    const actualMean = pnls.reduce((a, b) => a + b, 0) / pnls.length;
    const actualStd = Math.sqrt(pnls.reduce((s, r) => s + (r - actualMean) ** 2, 0) / pnls.length);
    const actualSharpe = actualStd !== 0 ? actualMean / actualStd : 0;

    // Bootstrap: resample trades with replacement, compute Sharpe for each
    let betterCount = 0;
    for (let sim = 0; sim < this.mcSims; sim++) {
      const sample = [];
      for (let i = 0; i < pnls.length; i++) {
        sample.push(pnls[Math.floor(Math.random() * pnls.length)]);
      }
      const simMean = sample.reduce((a, b) => a + b, 0) / sample.length;
      const simStd = Math.sqrt(sample.reduce((s, r) => s + (r - simMean) ** 2, 0) / sample.length);
      const simSharpe = simStd !== 0 ? simMean / simStd : 0;
      if (simSharpe >= actualSharpe) betterCount++;
    }

    const pValue = betterCount / this.mcSims;

    return {
      passed: pValue < this.mcPValue,
      pValue: Math.round(pValue * 10000) / 10000,
      actualTotal: pnls.reduce((a, b) => a + b, 0),
      actualSharpe: Math.round(actualSharpe * 1000) / 1000,
    };
  }

  /**
   * Stress Test: aplica shocks de precio y verifica que la estrategia sobrevive.
   */
  _stressTest(strategy, symbol, timeframe, features) {
    const results = [];

    for (const shockPct of this.stressShocks) {
      // Introduce artificial shock: modify a portion of closes
      const shockedFeatures = features.map(f => ({ ...f }));
      const shockStart = Math.floor(shockedFeatures.length * 0.7);
      for (let i = shockStart; i < shockedFeatures.length; i++) {
        shockedFeatures[i].close *= (1 - shockPct);
        shockedFeatures[i].low *= (1 - shockPct);
      }

      const result = backtester.run(strategy, symbol, timeframe, shockedFeatures);
      const metrics = computeMetrics(result.trades, result.equity);
      if (metrics) results.push({ shockPct, metrics });
    }

    const allPositive = results.every(r => r.metrics.totalReturn > 0);
    const worstDD = Math.max(...results.map(r => r.metrics.maxDrawdownPct));

    if (!allPositive) {
      return { passed: false, reason: 'shock causó retorno negativo', results };
    }
    if (worstDD > this.maxDrawdown * 1.5) {
      return { passed: false, reason: `drawdown bajo shock excesivo (${worstDD})`, results };
    }

    return { passed: true, results };
  }
}

export const validator = new Validator();
