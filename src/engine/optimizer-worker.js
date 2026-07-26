import { parentPort, workerData } from 'node:worker_threads';
import { backtester } from './backtester.js';
import { computeMetrics } from './metrics.js';
import { STRATEGY_TEMPLATES } from '../strategies/templates.js';

/**
 * Worker thread: ejecuta un backtest con parámetros dados.
 */
const { templateKey, params, features } = workerData;

try {
  const template = STRATEGY_TEMPLATES[templateKey];
  if (!template) {
    parentPort.postMessage(null);
  } else {
    const strategy = { template: templateKey, params };
    const result = backtester.run(strategy, '', '', features);
    const metrics = computeMetrics(result.trades, result.equity);
    parentPort.postMessage(metrics);
  }
} catch (err) {
  parentPort.postMessage(null);
}
