/**
 * Application: Optimizer — TPE + GA hybrid with worker pool.
 * Workers receive features as JSON, NOT as DB connections.
 * Main thread handles all DB persistence.
 */

import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { STRATEGY_TEMPLATES, getTemplateKeys, mutate, crossover, randomStrategy } from '../domain/strategy.js';
import { computeScore } from '../domain/metrics.js';
import { config } from '../config/index.js';
import { logger } from '../lib/logger.js';
import { queryAll } from '../infrastructure/database.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKER_PATH = path.join(__dirname, 'workers', 'backtest-worker.js');

export class Optimizer {
  constructor() {
    this.workerPool = [];
    this.activeWorkers = 0;
    this.maxConcurrent = config.numWorkers || 4;
  }

  async optimize(templateKey, symbol, timeframe) {
    logger.info(`Optimizing ${templateKey} ${symbol} ${timeframe}...`);
    const template = STRATEGY_TEMPLATES[templateKey];
    if (!template) throw new Error(`Template not found: ${templateKey}`);

    const features = await this._loadFeatures(symbol, timeframe);
    if (features.length < 100) {
      logger.warn(`Insufficient data for ${symbol} ${timeframe}`);
      return [];
    }

    // Phase 1: TPE
    logger.info('  TPE phase...');
    const tpeResults = await this._runTpe(templateKey, template, features);
    logger.info(`  TPE: ${tpeResults.length} evaluated, best score ${tpeResults[0]?.score || 'N/A'}`);

    // Phase 2: GA refinement
    logger.info('  GA phase...');
    const elite = tpeResults.slice(0, Math.max(3, Math.floor(tpeResults.length * config.optimizerEliteFraction)));
    const gaResults = await this._runGa(templateKey, template, features, elite);
    logger.info(`  GA: ${gaResults.length} evaluated, best score ${gaResults[0]?.score || 'N/A'}`);

    // Combine, deduplicate, sort
    const seen = new Set();
    const all = [...tpeResults, ...gaResults]
      .filter(r => {
        const key = JSON.stringify(r.params);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 20);

    logger.info(`  Optimization complete: top score ${all[0]?.score}`);
    return all;
  }

  async _runTpe(templateKey, template, features) {
    const iterations = config.optimizerIterations;
    const paramSpecs = template.params;

    let samples = [];
    for (let i = 0; i < Math.min(10, iterations); i++) {
      samples.push(randomParams(paramSpecs));
    }

    const initialResults = await this._evaluateParallel(templateKey, samples, features);
    const results = initialResults.filter(Boolean);

    if (results.length === 0) return [];
    results.sort((a, b) => b.score - a.score);

    const remaining = iterations - samples.length;
    for (let iter = 0; iter < remaining; iter++) {
      const splitIdx = Math.max(1, Math.floor(results.length * config.optimizerTpeGamma));
      const good = results.slice(0, splitIdx).map(r => r.params);

      if (good.length === 0) break;

      const newParams = tpeSample(good, paramSpecs);
      const metrics = await this._evaluate(templateKey, newParams, features);
      if (metrics) {
        results.push({ params: newParams, metrics, score: computeScore(metrics) });
        results.sort((a, b) => b.score - a.score);
      }
    }

    return results;
  }

  async _runGa(templateKey, template, features, elite) {
    const paramSpecs = template.params;
    let population = elite.map(e => e.params);

    while (population.length < config.optimizerPopulationSize) {
      population.push(randomParams(paramSpecs));
    }

    const results = [];

    for (let gen = 0; gen < config.optimizerGaGenerations; gen++) {
      const evaluated = await this._evaluateParallel(templateKey, population, features);

      evaluated.sort((a, b) => b.score - a.score);
      results.push(...evaluated);

      const eliteCount = Math.max(2, Math.floor(evaluated.length * config.optimizerEliteFraction));
      const newElite = evaluated.slice(0, eliteCount).map(e => e.params);

      population = [...newElite];
      while (population.length < config.optimizerPopulationSize) {
        const parentA = newElite[Math.floor(Math.random() * newElite.length)];
        const parentB = newElite[Math.floor(Math.random() * newElite.length)];
        let child = crossover(
          { template: templateKey, params: parentA },
          { template: templateKey, params: parentB },
          paramSpecs
        );
        if (Math.random() < config.optimizerGaMutationRate) {
          child = mutate(child, config.optimizerGaMutationRate, paramSpecs);
        }
        population.push(child.params);
      }
    }

    return results;
  }

  async _evaluateParallel(templateKey, paramsList, features) {
    const results = [];
    const chunks = [];
    for (let i = 0; i < paramsList.length; i += this.maxConcurrent) {
      chunks.push(paramsList.slice(i, i + this.maxConcurrent));
    }

    for (const chunk of chunks) {
      const promises = chunk.map(params => this._evaluate(templateKey, params, features));
      const metricsList = await Promise.all(promises);
      
      for (let i = 0; i < chunk.length; i++) {
        const metrics = metricsList[i];
        if (metrics) {
          results.push({ params: chunk[i], metrics, score: computeScore(metrics) });
        }
      }
    }

    return results;
  }

  _evaluate(templateKey, params, features) {
    const template = STRATEGY_TEMPLATES[templateKey];
    if (template) {
      for (const key of Object.keys(template.params)) {
        if (params[key] === undefined || params[key] === null || isNaN(params[key])) {
          return Promise.resolve(null);
        }
      }
    }

    return new Promise((resolve) => {
      const worker = new Worker(WORKER_PATH, {
        workerData: { templateKey, params, features },
      });

      const timeout = setTimeout(() => {
        worker.terminate();
        resolve(null);
      }, 30_000);

      worker.on('message', (metrics) => {
        clearTimeout(timeout);
        worker.terminate();
        resolve(metrics);
      });

      worker.on('error', () => {
        clearTimeout(timeout);
        worker.terminate();
        resolve(null);
      });
    });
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

function randomParams(paramSpecs) {
  const params = {};
  for (const [key, spec] of Object.entries(paramSpecs)) {
    if (spec.type === 'int') {
      params[key] = Math.floor(Math.random() * (spec.max - spec.min + 1)) + spec.min;
    } else {
      params[key] = Math.round((Math.random() * (spec.max - spec.min) + spec.min) * 1000) / 1000;
    }
  }
  return params;
}

function tpeSample(goodParams, paramSpecs) {
  const params = {};
  for (const [key, spec] of Object.entries(paramSpecs)) {
    const goodVals = goodParams.map(p => p[key]).filter(v => v !== undefined && v !== null && !isNaN(v));
    if (goodVals.length === 0) {
      params[key] = spec.type === 'int'
        ? Math.floor(Math.random() * (spec.max - spec.min + 1)) + spec.min
        : Math.round((Math.random() * (spec.max - spec.min) + spec.min) * 1000) / 1000;
      continue;
    }
    const mean = goodVals.reduce((a, b) => a + b, 0) / goodVals.length;
    const std = Math.sqrt(goodVals.reduce((s, v) => s + (v - mean) ** 2, 0) / goodVals.length) || (spec.type === 'int' ? 1 : 0.01);
    if (spec.type === 'int') {
      params[key] = Math.max(spec.min, Math.min(spec.max, Math.round(mean + (Math.random() - 0.5) * 2 * std)));
    } else {
      params[key] = Math.max(spec.min, Math.min(spec.max, Math.round((mean + (Math.random() - 0.5) * 2 * std) * 1000) / 1000));
    }
  }
  // Post-validation
  for (const key of Object.keys(paramSpecs)) {
    if (params[key] === undefined || params[key] === null || isNaN(params[key])) {
      const spec = paramSpecs[key];
      params[key] = spec.type === 'int'
        ? Math.floor(Math.random() * (spec.max - spec.min + 1)) + spec.min
        : Math.round((Math.random() * (spec.max - spec.min) + spec.min) * 1000) / 1000;
    }
  }
  return params;
}

export const optimizer = new Optimizer();
