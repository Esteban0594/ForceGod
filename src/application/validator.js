/**
 * Application: Validator — statistical validation of strategies.
 * Walk-Forward, Out-of-Sample, Monte Carlo, Stress Test.
 */

import { runBacktest } from '../domain/backtester.js';
import { computeMetrics, computeScore } from '../domain/metrics.js';
import { queryAll } from '../infrastructure/database.js';
import { config } from '../config/index.js';
import { logger } from '../lib/logger.js';

export class Validator {
  constructor() {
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

  async validate(strategy, symbol, timeframe) {
    const features = await this._loadFeatures(symbol, timeframe);
    if (features.length < 200) {
      return { passed: false, reason: 'insufficient data', results: {} };
    }

    const results = {};

    // 1. Full backtest (in-sample)
    const fullResult = runBacktest(strategy, features);
    results.inSample = computeMetrics(fullResult.trades, fullResult.equity);
    if (!results.inSample) {
      return { passed: false, reason: 'backtest failed', results };
    }

    if (results.inSample.totalTrades < this.minTrades) {
      return { passed: false, reason: `too few trades (${results.inSample.totalTrades})`, results };
    }
    if (results.inSample.profitFactor < this.minProfitFactor) {
      return { passed: false, reason: `low profit factor (${results.inSample.profitFactor})`, results };
    }
    if (results.inSample.maxDrawdownPct > this.maxDrawdown) {
      return { passed: false, reason: `excessive drawdown (${results.inSample.maxDrawdownPct})`, results };
    }
    if (results.inSample.sharpeRatio < this.minSharpe) {
      return { passed: false, reason: `low sharpe (${results.inSample.sharpeRatio})`, results };
    }

    // 2. Walk-Forward
    results.walkForward = this._walkForward(strategy, features);
    if (!results.walkForward.passed) {
      return { passed: false, reason: `walk-forward failed: ${results.walkForward.reason}`, results };
    }

    // 3. Out-of-Sample
    results.oos = this._outOfSample(strategy, features);
    if (!results.oos.passed) {
      return { passed: false, reason: `OOS failed: ${results.oos.reason}`, results };
    }

    // 4. Monte Carlo
    results.monteCarlo = this._monteCarlo(fullResult.trades);
    if (!results.monteCarlo.passed) {
      return { passed: false, reason: `MC failed: p=${results.monteCarlo.pValue}`, results };
    }

    // 5. Stress Test
    results.stressTest = this._stressTest(strategy, features);
    if (!results.stressTest.passed) {
      return { passed: false, reason: `stress test failed: ${results.stressTest.reason}`, results };
    }

    return { passed: true, reason: 'validated', results };
  }

  _walkForward(strategy, features) {
    const n = features.length;
    const foldSize = Math.floor(n / (this.walkForwardFolds + 1));
    const foldMetrics = [];

    for (let i = 0; i < this.walkForwardFolds; i++) {
      const testStart = (i + 1) * foldSize;
      const testEnd = Math.min((i + 2) * foldSize, n);
      const testFeatures = features.slice(testStart, testEnd);

      if (testFeatures.length < 50) continue;

      const result = runBacktest(strategy, testFeatures);
      const metrics = computeMetrics(result.trades, result.equity);
      if (metrics) foldMetrics.push(metrics);
    }

    if (foldMetrics.length === 0) {
      return { passed: false, reason: 'no valid folds' };
    }

    const pfValues = foldMetrics.map(m => m.profitFactor).filter(pf => isFinite(pf));
    const meanPf = pfValues.reduce((a, b) => a + b, 0) / pfValues.length;
    const minPf = Math.min(...pfValues);
    const positiveFolds = foldMetrics.filter(m => m.totalReturn > 0).length;

    if (positiveFolds < Math.ceil(this.walkForwardFolds * 0.6)) {
      return { passed: false, reason: `only ${positiveFolds}/${this.walkForwardFolds} positive folds`, meanPf, minPf };
    }

    return { passed: true, meanPf, minPf, positiveFolds, foldMetrics };
  }

  _outOfSample(strategy, features) {
    const splitIdx = Math.floor(features.length * (1 - this.oosFraction));
    const testFeatures = features.slice(splitIdx);

    if (testFeatures.length < 50) {
      return { passed: false, reason: 'insufficient OOS data' };
    }

    const result = runBacktest(strategy, testFeatures);
    const metrics = computeMetrics(result.trades, result.equity);

    if (!metrics) return { passed: false, reason: 'OOS backtest failed' };
    if (metrics.totalReturn <= 0) return { passed: false, reason: `negative OOS return (${metrics.totalReturn})`, metrics };
    if (metrics.maxDrawdownPct > this.maxDrawdown * 1.2) {
      return { passed: false, reason: `excessive OOS drawdown (${metrics.maxDrawdownPct})`, metrics };
    }

    return { passed: true, metrics };
  }

  _monteCarlo(trades) {
    if (trades.length < 10) {
      return { passed: false, reason: 'too few trades for MC', pValue: 1 };
    }

    const pnls = trades.map(t => t.pnl);
    const actualMean = pnls.reduce((a, b) => a + b, 0) / pnls.length;
    const actualStd = Math.sqrt(pnls.reduce((s, r) => s + (r - actualMean) ** 2, 0) / pnls.length);
    const actualSharpe = actualStd !== 0 ? actualMean / actualStd : 0;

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

  _stressTest(strategy, features) {
    const results = [];

    for (const shockPct of this.stressShocks) {
      const shockedFeatures = features.map(f => ({ ...f }));
      const shockStart = Math.floor(shockedFeatures.length * 0.7);
      for (let i = shockStart; i < shockedFeatures.length; i++) {
        shockedFeatures[i].close *= (1 - shockPct);
        shockedFeatures[i].low *= (1 - shockPct);
      }

      const result = runBacktest(strategy, shockedFeatures);
      const metrics = computeMetrics(result.trades, result.equity);
      if (metrics) results.push({ shockPct, metrics });
    }

    if (results.length === 0) {
      return { passed: false, reason: 'no stress results' };
    }

    const allPositive = results.every(r => r.metrics.totalReturn > 0);
    const worstDD = Math.max(...results.map(r => r.metrics.maxDrawdownPct));

    if (!allPositive) {
      return { passed: false, reason: 'shock caused negative return', results };
    }
    if (worstDD > this.maxDrawdown * 1.5) {
      return { passed: false, reason: `excessive drawdown under shock (${worstDD})`, results };
    }

    return { passed: true, results };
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
}

export const validator = new Validator();
