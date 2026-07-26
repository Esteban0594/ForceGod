import { BybitRest } from './bybit-rest.js';
import { getDb, monthsAgoTs, nowTs, TIMEFRAME_SECONDS } from '../db/index.js';
import { config } from '../config/index.js';
import { logger } from '../lib/logger.js';

const RATE_LIMIT_MS = config.restRateLimitMs;

/**
 * DataCollector: descarga y sincroniza datos de mercado.
 * Primera vez: 6 meses de OHLCV. Después: WS para live.
 */
export class DataCollector {
  constructor() {
    this.rest = new BybitRest();
    this.symbols = config.symbols;
    this.timeframes = config.collectTimeframes;
    this.db = getDb();
  }

  async collectAll() {
    const startTs = monthsAgoTs(config.collectLookbackMonths);
    logger.info('Iniciando colección masiva', {
      symbols: this.symbols,
      timeframes: this.timeframes,
      months: config.collectLookbackMonths,
    });

    for (const symbol of this.symbols) {
      await this._collectSymbol(symbol, startTs);
    }

    logger.info('Colección completa');
  }

  async _collectSymbol(symbol, startTs) {
    logger.info(`Coleccionando ${symbol}...`);

    for (const tf of this.timeframes) {
      await this._collectTimeframe(symbol, tf, startTs);
    }

    await this._collectFunding(symbol);
    await this._collectOpenInterest(symbol);
    await this._collectTrades(symbol);

    logger.info(`${symbol} completado`);
  }

  async _collectTimeframe(symbol, tf, startTs) {
    const tfSecs = TIMEFRAME_SECONDS[tf];
    let currentTs = startTs;
    let totalInserted = 0;
    const endTs = nowTs();

    while (currentTs < endTs) {
      const batch = await this.rest.getKlines(symbol, this._tfToBybit(tf), 200, currentTs * 1000);
      if (!batch || batch.length === 0) break;

      const stmt = this.db.prepare(`
        INSERT OR REPLACE INTO ohlcv (symbol, timeframe, ts, open, high, low, close, volume)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);

      this.db.exec('BEGIN');
      for (const row of batch) {
        stmt.run(symbol, tf, row.ts, row.open, row.high, row.low, row.close, row.volume);
      }
      this.db.exec('COMMIT');

      totalInserted += batch.length;
      currentTs = batch[batch.length - 1].ts + tfSecs;
      await this._sleep(RATE_LIMIT_MS);
    }

    logger.debug(`  ${symbol} ${tf}: ${totalInserted} velas`);
  }

  async _collectFunding(symbol) {
    try {
      const data = await this.rest.getFundingHistory(symbol);
      const stmt = this.db.prepare('INSERT OR REPLACE INTO funding (symbol, ts, rate) VALUES (?, ?, ?)');
      this.db.exec('BEGIN');
      for (const row of data) stmt.run(symbol, row.ts, row.rate);
      this.db.exec('COMMIT');
      logger.debug(`  ${symbol} funding: ${data.length} registros`);
    } catch (err) {
      logger.warn(`  ${symbol} funding: ${err.message}`);
    }
  }

  async _collectOpenInterest(symbol) {
    try {
      const data = await this.rest.getOpenInterest(symbol);
      const stmt = this.db.prepare('INSERT OR REPLACE INTO open_interest (symbol, ts, value) VALUES (?, ?, ?)');
      this.db.exec('BEGIN');
      for (const row of data) stmt.run(symbol, row.ts, row.value);
      this.db.exec('COMMIT');
      logger.debug(`  ${symbol} OI: ${data.length} registros`);
    } catch (err) {
      logger.warn(`  ${symbol} OI: ${err.message}`);
    }
  }

  async _collectTrades(symbol) {
    try {
      const data = await this.rest.getRecentTrades(symbol, 200);
      if (!data || data.length === 0) return;
      const stmt = this.db.prepare(`
        INSERT OR REPLACE INTO taker_volume (symbol, ts, buy_volume, sell_volume)
        VALUES (?, ?, ?, ?)
      `);
      // Agregar por hora
      const hourly = new Map();
      for (const trade of data) {
        const hour = Math.floor(trade.ts / 3600) * 3600;
        if (!hourly.has(hour)) hourly.set(hour, { buy: 0, sell: 0 });
        if (trade.side === 'Buy') hourly.get(hour).buy += trade.qty;
        else hourly.get(hour).sell += trade.qty;
      }
      this.db.exec('BEGIN');
      for (const [ts, vol] of hourly) {
        stmt.run(symbol, ts, vol.buy, vol.sell);
      }
      this.db.exec('COMMIT');
      logger.debug(`  ${symbol} trades: ${hourly.size} horas agregadas`);
    } catch (err) {
      logger.warn(`  ${symbol} trades: ${err.message}`);
    }
  }

  async syncIncremental() {
    const endTs = nowTs();
    for (const symbol of this.symbols) {
      for (const tf of this.timeframes) {
        const lastTs = this.db.prepare(
          'SELECT MAX(ts) as m FROM ohlcv WHERE symbol = ? AND timeframe = ?'
        ).get(symbol, tf)?.m || (endTs - 86400);
        const missing = endTs - lastTs;
        if (missing > TIMEFRAME_SECONDS[tf]) {
          const count = Math.ceil(missing / TIMEFRAME_SECONDS[tf]);
          const batch = await this.rest.getKlines(symbol, this._tfToBybit(tf), Math.min(count, 200));
          const stmt = this.db.prepare(`
            INSERT OR REPLACE INTO ohlcv (symbol, timeframe, ts, open, high, low, close, volume)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          `);
          this.db.exec('BEGIN');
          for (const row of batch) {
            stmt.run(symbol, tf, row.ts, row.open, row.high, row.low, row.close, row.volume);
          }
          this.db.exec('COMMIT');
          logger.debug(`  sync ${symbol} ${tf}: +${batch.length}`);
        }
      }
    }
  }

  _tfToBybit(tf) {
    const map = { '1m': '1', '5m': '5', '15m': '15', '1h': '60', '4h': '240', '1d': 'D' };
    return map[tf] || '60';
  }

  _sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

export const collector = new DataCollector();
