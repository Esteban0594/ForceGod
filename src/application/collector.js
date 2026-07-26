/**
 * Application: DataCollector — downloads and syncs market data.
 * Uses infrastructure/ for HTTP and database.
 */

import { BybitRest } from '../infrastructure/collectors/bybit-rest.js';
import { query, bulkInsert, queryOne } from '../infrastructure/database.js';
import { config } from '../config/index.js';
import { logger } from '../lib/logger.js';

const TIMEFRAME_SECONDS = {
  '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400,
};

export class DataCollector {
  constructor() {
    this.rest = new BybitRest();
    this.symbols = config.symbols;
    this.timeframes = config.collectTimeframes;
  }

  async collectAll() {
    const startTs = monthsAgoTs(config.collectLookbackMonths);
    logger.info('Starting bulk collection', {
      symbols: this.symbols,
      timeframes: this.timeframes,
      months: config.collectLookbackMonths,
    });

    for (const symbol of this.symbols) {
      await this._collectSymbol(symbol, startTs);
    }

    logger.info('Bulk collection complete');
  }

  async _collectSymbol(symbol, startTs) {
    logger.info(`Collecting ${symbol}...`);

    for (const tf of this.timeframes) {
      await this._collectTimeframe(symbol, tf, startTs);
    }

    await this._collectFunding(symbol);
    await this._collectOpenInterest(symbol);
    await this._collectTrades(symbol);

    logger.info(`${symbol} complete`);
  }

  async _collectTimeframe(symbol, tf, startTs) {
    const tfSecs = TIMEFRAME_SECONDS[tf];
    let currentTs = startTs;
    let totalInserted = 0;
    const endTs = nowTs();

    while (currentTs < endTs) {
      const batch = await this.rest.getKlines(symbol, tfToBybit(tf), 200, currentTs * 1000);
      if (!batch || batch.length === 0) break;

      const rows = batch.map(row => [
        symbol, tf, row.ts, row.open, row.high, row.low, row.close, row.volume,
      ]);

      await bulkInsert('ohlcv',
        ['symbol', 'timeframe', 'ts', 'open', 'high', 'low', 'close', 'volume'],
        rows
      );

      totalInserted += batch.length;
      currentTs = batch[batch.length - 1].ts + tfSecs;
      await sleep(config.restRateLimitMs);
    }

    logger.debug(`  ${symbol} ${tf}: ${totalInserted} candles`);
  }

  async _collectFunding(symbol) {
    try {
      const data = await this.rest.getFundingHistory(symbol);
      const rows = data.map(row => [symbol, row.ts, row.rate]);
      await bulkInsert('funding', ['symbol', 'ts', 'rate'], rows);
      logger.debug(`  ${symbol} funding: ${data.length} records`);
    } catch (err) {
      logger.warn(`  ${symbol} funding: ${err.message}`);
    }
  }

  async _collectOpenInterest(symbol) {
    try {
      const data = await this.rest.getOpenInterest(symbol);
      const rows = data.map(row => [symbol, row.ts, row.value]);
      await bulkInsert('open_interest', ['symbol', 'ts', 'value'], rows);
      logger.debug(`  ${symbol} OI: ${data.length} records`);
    } catch (err) {
      logger.warn(`  ${symbol} OI: ${err.message}`);
    }
  }

  async _collectTrades(symbol) {
    try {
      const data = await this.rest.getRecentTrades(symbol, 200);
      if (!data || data.length === 0) return;

      const hourly = new Map();
      for (const trade of data) {
        const hour = Math.floor(trade.ts / 3600) * 3600;
        if (!hourly.has(hour)) hourly.set(hour, { buy: 0, sell: 0 });
        if (trade.side === 'Buy') hourly.get(hour).buy += trade.qty;
        else hourly.get(hour).sell += trade.qty;
      }

      const rows = [...hourly.entries()].map(([ts, vol]) => [symbol, ts, vol.buy, vol.sell]);
      await bulkInsert('taker_volume', ['symbol', 'ts', 'buy_volume', 'sell_volume'], rows);
      logger.debug(`  ${symbol} trades: ${hourly.size} hours aggregated`);
    } catch (err) {
      logger.warn(`  ${symbol} trades: ${err.message}`);
    }
  }

  async syncIncremental() {
    const endTs = nowTs();
    for (const symbol of this.symbols) {
      for (const tf of this.timeframes) {
        const last = await queryOne(
          'SELECT MAX(ts) as m FROM ohlcv WHERE symbol = $1 AND timeframe = $2',
          [symbol, tf]
        );
        const lastTs = last?.m || (endTs - 86400);
        const missing = endTs - lastTs;
        if (missing > TIMEFRAME_SECONDS[tf]) {
          const count = Math.ceil(missing / TIMEFRAME_SECONDS[tf]);
          const batch = await this.rest.getKlines(symbol, tfToBybit(tf), Math.min(count, 200));
          const rows = batch.map(row => [
            symbol, tf, row.ts, row.open, row.high, row.low, row.close, row.volume,
          ]);
          await bulkInsert('ohlcv',
            ['symbol', 'timeframe', 'ts', 'open', 'high', 'low', 'close', 'volume'],
            rows
          );
          logger.debug(`  sync ${symbol} ${tf}: +${batch.length}`);
        }
      }
    }
  }
}

function tfToBybit(tf) {
  const map = { '1m': '1', '5m': '5', '15m': '15', '1h': '60', '4h': '240', '1d': 'D' };
  return map[tf] || '60';
}

function nowTs() { return Math.floor(Date.now() / 1000); }
function monthsAgoTs(months) {
  const d = new Date();
  d.setMonth(d.getMonth() - months);
  return Math.floor(d.getTime() / 1000);
}
function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

export const collector = new DataCollector();
