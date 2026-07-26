/**
 * Worker thread: executes a single backtest with given parameters.
 * NO DB imports. Receives features as workerData.
 */

import { parentPort, workerData } from 'node:worker_threads';
import { runBacktest } from '../../domain/backtester.js';
import { computeMetrics } from '../../domain/metrics.js';

const { templateKey, params, features } = workerData;

try {
  const strategy = { template: templateKey, params };
  const result = runBacktest(strategy, features);
  const metrics = computeMetrics(result.trades, result.equity);
  parentPort.postMessage(metrics);
} catch {
  parentPort.postMessage(null);
}
