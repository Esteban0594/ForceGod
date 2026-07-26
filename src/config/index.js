import os from 'node:os';

process.loadEnvFile?.('.env');

function requireEnv(key, fallback) {
  const val = process.env[key] ?? fallback;
  if (val === undefined) throw new Error(`Missing required env var: ${key}`);
  return val;
}

export const config = {
  host: process.env.HOST || '0.0.0.0',
  port: Number(process.env.PORT) || 3000,

  databaseUrl: process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/tradgod',
  databasePath: process.env.DATABASE_PATH || './data/tradgod.db',

  symbols: (process.env.SYMBOLS || 'BTCUSDT,ETHUSDT,SOLUSDT,BNBUSDT,XRPUSDT,DOGEUSDT').split(','),
  collectTimeframes: (process.env.TIMEFRAMES || '1h,4h,1d').split(','),
  collectLookbackMonths: Number(process.env.LOOKBACK_MONTHS) || 6,

  bybitBaseUrl: process.env.BYBIT_BASE_URL || (process.env.BYBIT_TESTNET === 'true' ? 'https://api-testnet.bybit.com' : 'https://api.bybit.com'),
  bybitWsUrl: process.env.BYBIT_WS_URL || (process.env.BYBIT_TESTNET === 'true' ? 'wss://stream-testnet.bybit.com/v5/public/linear' : 'wss://stream.bybit.com/v5/public/linear'),
  bybitApiKey: process.env.BYBIT_API_KEY || '',
  bybitApiSecret: process.env.BYBIT_API_SECRET || '',
  bybitTestnet: process.env.BYBIT_TESTNET === 'true',
  restRateLimitMs: Number(process.env.REST_RATE_LIMIT_MS) || 200,
  syncIntervalMs: Number(process.env.SYNC_INTERVAL_MS) || 60_000,
  featuresLookback: Number(process.env.FEATURES_LOOKBACK) || 200,

  poolSize: Number(process.env.POOL_SIZE) || 10,
  numWorkers: Number(process.env.NUM_WORKERS) || Math.max(2, os.cpus().length - 1),

  optimizerIterations: Number(process.env.OPTIMIZER_ITERATIONS) || 50,
  optimizerPopulationSize: Number(process.env.OPTIMIZER_POPULATION_SIZE) || 20,
  optimizerEliteFraction: Number(process.env.OPTIMIZER_ELITE_FRACTION) || 0.2,
  optimizerTpeGamma: Number(process.env.OPTIMIZER_TPE_GAMMA) || 0.25,
  optimizerGaGenerations: Number(process.env.OPTIMIZER_GA_GENERATIONS) || 3,
  optimizerGaMutationRate: Number(process.env.OPTIMIZER_GA_MUTATION_RATE) || 0.3,

  validationMinTrades: Number(process.env.VALIDATION_MIN_TRADES) || 20,
  validationWalkForwardFolds: Number(process.env.VALIDATION_WF_FOLDS) || 5,
  validationOosFraction: Number(process.env.VALIDATION_OOS_FRACTION) || 0.3,
  validationMonteCarloSims: Number(process.env.VALIDATION_MC_SIMS) || 1000,
  validationMonteCarloPValue: Number(process.env.VALIDATION_MC_PVALUE) || 0.05,
  validationMaxDrawdown: Number(process.env.VALIDATION_MAX_DD) || 0.30,
  validationMinProfitFactor: Number(process.env.VALIDATION_MIN_PF) || 1.3,
  validationMinSharpe: Number(process.env.VALIDATION_MIN_SHARPE) || 0.5,
  validationStressTestShocks: [0.05, 0.10, 0.15, 0.20],

  metaCheckIntervalMs: Number(process.env.META_CHECK_INTERVAL_MS) || 300_000,
  metaDegradationThreshold: Number(process.env.META_DEGRADATION_THRESHOLD) || 0.3,

  logLevel: process.env.LOG_LEVEL || 'info',
  logFile: process.env.LOG_FILE || null,
  backupEnabled: process.env.BACKUP_ENABLED === 'true',
  backupIntervalMs: Number(process.env.BACKUP_INTERVAL_MS) || 86_400_000,
};
