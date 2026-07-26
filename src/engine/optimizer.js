import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import os from 'node:os';
import { backtester } from './backtester.js';
import { computeMetrics, computeScore } from './metrics.js';
import { strategyGenerator } from '../strategies/index.js';
import { STRATEGY_TEMPLATES } from '../strategies/templates.js';
import { logger } from '../lib/logger.js';
import { config } from '../config/index.js';

const NUM_WORKERS = config.numWorkers;
const TPE_GAMMA = config.optimizerTpeGamma;
const GA_POPULATION = config.optimizerPopulationSize;
const GA_ELITE_FRAC = config.optimizerEliteFraction;
const GA_GENERATIONS = 5;
const GA_MUTATION_RATE = 0.3;

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Optimizador TPE + GA híbrido.
 * Fase 1: TPE explora el espacio eficientemente.
 * Fase 2: GA refina con cruzamiento y mutación.
 */
export class Optimizer {
  constructor() {
    this.workers = [];
  }

  /**
   * Optimiza un template para un símbolo/timeframe.
   * @param {string} templateKey
   * @param {string} symbol
   * @param {string} timeframe
   * @returns {Promise<Array>} mejores estrategias con métricas
   */
  async optimize(templateKey, symbol, timeframe) {
    logger.info(`Optimizando ${templateKey} ${symbol} ${timeframe}...`);
    const template = STRATEGY_TEMPLATES[templateKey];
    if (!template) throw new Error(`Template no encontrado: ${templateKey}`);

    // Cargar features una vez (compartido entre workers)
    const features = backtester._loadFeatures(symbol, timeframe);
    if (features.length < 100) {
      logger.warn(`Datos insuficientes para ${symbol} ${timeframe}`);
      return [];
    }

    // Fase 1: TPE
    logger.info('  Fase TPE...');
    const tpeResults = await this._runTpe(templateKey, template, features);
    logger.info(`  TPE: ${tpeResults.length} evaluadas, mejor score ${tpeResults[0]?.score || 'N/A'}`);

    // Fase 2: GA refinamiento
    logger.info('  Fase GA...');
    const elite = tpeResults.slice(0, Math.max(3, Math.floor(tpeResults.length * GA_ELITE_FRAC)));
    const gaResults = await this._runGa(templateKey, template, features, elite);
    logger.info(`  GA: ${gaResults.length} evaluadas, mejor score ${gaResults[0]?.score || 'N/A'}`);

    // Combinar, deduplicar y ordenar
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

    logger.info(`  Optimización completa: top score ${all[0]?.score}`);
    return all;
  }

  /**
   * TPE: explora el espacio de parámetros eficientemente.
   */
  async _runTpe(templateKey, template, features) {
    const iterations = config.optimizerIterations;
    const paramSpecs = template.params;

    // Generar muestras iniciales aleatorias
    let samples = [];
    for (let i = 0; i < 20; i++) {
      samples.push(this._randomParams(paramSpecs));
    }

    // Evaluar
    const results = [];
    for (const params of samples) {
      const metrics = await this._evaluateInWorker(templateKey, params, features);
      if (metrics) {
        results.push({ params, metrics, score: computeScore(metrics) });
      }
    }

    if (results.length === 0) return [];

    results.sort((a, b) => b.score - a.score);

    // TPE iterations
    for (let iter = 0; iter < iterations; iter++) {
      // Split into good/bad by gamma quantile
      const splitIdx = Math.max(1, Math.floor(results.length * TPE_GAMMA));
      const good = results.slice(0, splitIdx).map(r => r.params);
      const bad = results.slice(splitIdx).map(r => r.params);

      if (good.length === 0) break;

      // Sample from good (with noise)
      const newParams = this._tpeSample(good, bad, paramSpecs);
      const metrics = await this._evaluateInWorker(templateKey, newParams, features);
      if (metrics) {
        results.push({ params: newParams, metrics, score: computeScore(metrics) });
        results.sort((a, b) => b.score - a.score);
      }
    }

    return results;
  }

  /**
   * GA: cruza y muta los mejores individuos.
   */
  async _runGa(templateKey, template, features, elite) {
    const paramSpecs = template.params;
    let population = elite.map(e => e.params);

    // Fill population
    while (population.length < GA_POPULATION) {
      population.push(this._randomParams(paramSpecs));
    }

    const results = [];

    for (let gen = 0; gen < GA_GENERATIONS; gen++) {
      // Evaluate
      const evaluated = [];
      for (const params of population) {
        const metrics = await this._evaluateInWorker(templateKey, params, features);
        if (metrics) evaluated.push({ params, metrics, score: computeScore(metrics) });
      }

      evaluated.sort((a, b) => b.score - a.score);
      results.push(...evaluated);

      // Selection
      const eliteCount = Math.max(2, Math.floor(evaluated.length * GA_ELITE_FRAC));
      const newElite = evaluated.slice(0, eliteCount).map(e => e.params);

      // Breed
      population = [...newElite];
      while (population.length < GA_POPULATION) {
        const parentA = newElite[Math.floor(Math.random() * newElite.length)];
        const parentB = newElite[Math.floor(Math.random() * newElite.length)];
        let child = strategyGenerator.crossover(
          { template: templateKey, params: parentA },
          { template: templateKey, params: parentB },
          paramSpecs
        );
        if (Math.random() < GA_MUTATION_RATE) {
          child = strategyGenerator.mutate(child, GA_MUTATION_RATE, paramSpecs);
        }
        population.push(child.params);
      }
    }

    return results;
  }

  /**
   * Ejecuta backtest en un worker thread.
   */
  _evaluateInWorker(templateKey, params, features) {
    // Validate params have all required keys
    const template = STRATEGY_TEMPLATES[templateKey];
    if (template) {
      for (const key of Object.keys(template.params)) {
        if (params[key] === undefined || params[key] === null || isNaN(params[key])) {
          return Promise.resolve(null);
        }
      }
    }

    return new Promise((resolve) => {
      const workerPath = path.join(__dirname, 'optimizer-worker.js');
      const worker = new Worker(workerPath, {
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

  _randomParams(paramSpecs) {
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

  _tpeSample(goodParams, badParams, paramSpecs) {
    const params = {};
    for (const [key, spec] of Object.entries(paramSpecs)) {
      const goodVals = goodParams.map(p => p[key]).filter(v => v !== undefined && v !== null && !isNaN(v));
      if (goodVals.length === 0) {
        // Fallback to random
        if (spec.type === 'int') {
          params[key] = Math.floor(Math.random() * (spec.max - spec.min + 1)) + spec.min;
        } else {
          params[key] = Math.round((Math.random() * (spec.max - spec.min) + spec.min) * 1000) / 1000;
        }
        continue;
      }
      if (spec.type === 'int') {
        const goodMean = goodVals.reduce((a, b) => a + b, 0) / goodVals.length;
        const goodStd = Math.sqrt(goodVals.reduce((s, v) => s + (v - goodMean) ** 2, 0) / goodVals.length) || 1;
        let val = Math.round(goodMean + (Math.random() - 0.5) * 2 * goodStd);
        params[key] = Math.max(spec.min, Math.min(spec.max, val));
      } else {
        const goodMean = goodVals.reduce((a, b) => a + b, 0) / goodVals.length;
        const goodStd = Math.sqrt(goodVals.reduce((s, v) => s + (v - goodMean) ** 2, 0) / goodVals.length) || 0.01;
        let val = goodMean + (Math.random() - 0.5) * 2 * goodStd;
        params[key] = Math.max(spec.min, Math.min(spec.max, Math.round(val * 1000) / 1000));
      }
    }
    // Debug: verify all keys present
    for (const key of Object.keys(paramSpecs)) {
      if (params[key] === undefined || params[key] === null || isNaN(params[key])) {
        logger.warn(`TPE generated invalid param ${key}, falling back to random`);
        const spec = paramSpecs[key];
        if (spec.type === 'int') {
          params[key] = Math.floor(Math.random() * (spec.max - spec.min + 1)) + spec.min;
        } else {
          params[key] = Math.round((Math.random() * (spec.max - spec.min) + spec.min) * 1000) / 1000;
        }
      }
    }
    return params;
  }
}

export const optimizer = new Optimizer();
