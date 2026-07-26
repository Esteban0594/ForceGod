import { getDb } from '../db/index.js';
import { config } from '../config/index.js';
import { logger } from '../lib/logger.js';
import {
  ema, sma, rsi, atr, adx, macd, bollingerBands, vwap, momentum,
  stochastic, cci, rollingStd, rollingMax, rollingMin, roc, williamsR,
  obv, emaSlope, trueRange,
} from './indicators.js';

const LOOKBACK = config.featuresLookback;

/**
 * FeatureBuilder: calcula todas las features por barra y las guarda en DB.
 * Lee OHLCV + funding + OI + liquidaciones + taker_volume y produce
 * un JSON de features por cada barra.
 */
export class FeatureBuilder {
  constructor() {
    this.db = getDb();
  }

  /**
   * Calcula features para un símbolo y timeframe dados.
   * @param {string} symbol
   * @param {string} timeframe
   */
  build(symbol, timeframe) {
    const candles = this._loadCandles(symbol, timeframe);
    if (candles.length < 50) {
      logger.warn(`Features ${symbol} ${timeframe}: datos insuficientes (${candles.length})`);
      return 0;
    }

    const closes = candles.map(c => c.close);
    const highs = candles.map(c => c.high);
    const lows = candles.map(c => c.low);
    const opens = candles.map(c => c.open);
    const volumes = candles.map(c => c.volume);
    const timestamps = candles.map(c => c.ts);

    // Calcular todos los indicadores
    const rsi14 = rsi(closes, 14);
    const rsi21 = rsi(closes, 21);
    const ema9 = ema(closes, 9);
    const ema21 = ema(closes, 21);
    const ema50 = ema(closes, 50);
    const ema100 = ema(closes, 100);
    const ema200 = ema(closes, 200);
    const sma20 = sma(closes, 20);
    const sma50 = sma(closes, 50);
    const sma100 = sma(closes, 100);
    const atr14 = atr(highs, lows, closes, 14);
    const atr21 = atr(highs, lows, closes, 21);
    const adx14 = adx(highs, lows, closes, 14);
    const { macd: macdLine, signal: macdSignal, histogram: macdHist } = macd(closes);
    const { mid: bbMid, upper: bbUpper, lower: bbLower } = bollingerBands(closes, 20, 2);
    const vwapArr = vwap(highs, lows, closes, volumes);
    const mom10 = momentum(closes, 10);
    const mom21 = momentum(closes, 21);
    const { k: stochK, d: stochD } = stochastic(highs, lows, closes);
    const cci20 = cci(highs, lows, closes, 20);
    const std20 = rollingStd(closes, 20);
    const std50 = rollingStd(closes, 50);
    const rMax20 = rollingMax(highs, 20);
    const rMin20 = rollingMin(lows, 20);
    const roc12 = roc(closes, 12);
    const roc21 = roc(closes, 21);
    const willR14 = williamsR(highs, lows, closes, 14);
    const obvArr = obv(closes, volumes);
    const emaSlope9 = emaSlope(ema9, 5);
    const emaSlope21 = emaSlope(ema21, 5);
    const tr14 = trueRange(highs, lows, closes);
    const bbWidth = bbUpper.map((u, i) => {
      if (isNaN(u) || isNaN(bbLower[i]) || isNaN(bbMid[i])) return NaN;
      return (u - bbLower[i]) / bbMid[i];
    });

    // Market profile: volume at price (simplificado - POC y VA por ventana)
    const marketProfile = this._calcMarketProfile(candles, 20);

    // External data
    const fundingData = this._loadFunding(symbol);
    const oiData = this._loadOpenInterest(symbol);
    const liqData = this._loadLiquidations(symbol);

    // Build features JSON per bar
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO features (symbol, timeframe, ts, payload)
      VALUES (?, ?, ?, ?)
    `);

    this.db.exec('BEGIN');
    try {
      for (let i = 0; i < candles.length; i++) {
        const features = {
          // Price
          open: opens[i], high: highs[i], low: lows[i], close: closes[i], volume: volumes[i],
          // Trend
          ema9: ema9[i], ema21: ema21[i], ema50: ema50[i], ema100: ema100[i], ema200: ema200[i],
          sma20: sma20[i], sma50: sma50[i], sma100: sma100[i],
          emaSlope9: emaSlope9[i], emaSlope21: emaSlope21[i],
          // Momentum
          rsi14: rsi14[i] ?? null, rsi21: rsi21[i] ?? null,
          macd: macdLine[i] ?? null, macdSignal: macdSignal[i] ?? null, macdHist: macdHist[i] ?? null,
          momentum10: mom10[i] ?? null, momentum21: mom21[i] ?? null,
          roc12: roc12[i] ?? null, roc21: roc21[i] ?? null,
          stochK: stochK[i] ?? null, stochD: stochD[i] ?? null,
          cci20: cci20[i] ?? null,
          williamsR14: willR14[i] ?? null,
          adx14: adx14[i] ?? null,
          // Volatility
          atr14: atr14[i], atr21: atr21[i],
          std20: std20[i], std50: std50[i],
          bbMid: bbMid[i], bbUpper: bbUpper[i], bbLower: bbLower[i], bbWidth: bbWidth[i],
          tr14: tr14[i],
          // Volume
          vwap: vwapArr[i], obv: obvArr[i],
          volumeSma20: sma(volumes, 20)[i],
          volumeRatio: i > 0 ? volumes[i] / (sma(volumes, 20)[i] || 1) : 1,
          // Market Profile
          poc: marketProfile[i]?.poc || null,
          vaHigh: marketProfile[i]?.vaHigh || null,
          vaLow: marketProfile[i]?.vaLow || null,
          // Ranges
          rMax20: rMax20[i], rMin20: rMin20[i],
          // External
          fundingRate: this._nearest(fundingData, timestamps[i])?.rate || null,
          openInterest: this._nearest(oiData, timestamps[i])?.value || null,
          // Liquidations (reciente)
          liqBuyRecent: this._recentLiqs(liqData, timestamps[i], 'Buy', 3600),
          liqSellRecent: this._recentLiqs(liqData, timestamps[i], 'Sell', 3600),
          // Price action
          bodySize: Math.abs(closes[i] - opens[i]),
          upperWick: highs[i] - Math.max(closes[i], opens[i]),
          lowerWick: Math.min(closes[i], opens[i]) - lows[i],
          // Distance from key levels
          distEma9: closes[i] && ema9[i] ? (closes[i] - ema9[i]) / ema9[i] : null,
          distEma21: closes[i] && ema21[i] ? (closes[i] - ema21[i]) / ema21[i] : null,
          distEma50: closes[i] && ema50[i] ? (closes[i] - ema50[i]) / ema50[i] : null,
          distBbUpper: closes[i] && bbUpper[i] ? (closes[i] - bbUpper[i]) / bbUpper[i] : null,
          distBbLower: closes[i] && bbLower[i] ? (closes[i] - bbLower[i]) / bbLower[i] : null,
        };
        stmt.run(symbol, timeframe, timestamps[i], JSON.stringify(features));
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    logger.info(`Features ${symbol} ${timeframe}: ${candles.length} barras`);
    return candles.length;
  }

  /**
   * Carga OHLCV de la DB.
   */
  _loadCandles(symbol, timeframe) {
    return this.db.prepare(`
      SELECT ts, open, high, low, close, volume
      FROM ohlcv WHERE symbol = ? AND timeframe = ?
      ORDER BY ts ASC
    `).all(symbol, timeframe);
  }

  _loadFunding(symbol) {
    return this.db.prepare('SELECT ts, rate FROM funding WHERE symbol = ? ORDER BY ts ASC').all(symbol);
  }

  _loadOpenInterest(symbol) {
    return this.db.prepare('SELECT ts, value FROM open_interest WHERE symbol = ? ORDER BY ts ASC').all(symbol);
  }

  _loadLiquidations(symbol) {
    return this.db.prepare('SELECT ts, side, qty FROM liquidations WHERE symbol = ? ORDER BY ts ASC').all(symbol);
  }

  /**
   * Encuentra el valor más cercano a un timestamp dado (búsqueda binaria).
   */
  _nearest(data, ts) {
    if (!data || data.length === 0) return null;
    let lo = 0, hi = data.length - 1;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (data[mid].ts < ts) lo = mid + 1; else hi = mid;
    }
    return data[lo];
  }

  /**
   * Suma liquidaciones en una ventana de tiempo antes del timestamp.
   */
  _recentLiqs(liqs, ts, side, windowSecs) {
    if (!liqs) return 0;
    let sum = 0;
    for (const liq of liqs) {
      if (liq.side === side && liq.ts >= ts - windowSecs && liq.ts <= ts) sum += liq.qty;
    }
    return sum;
  }

  /**
   * Calcula Point of Control y Value Area por ventana de barras.
   */
  _calcMarketProfile(candles, period) {
    const result = new Array(candles.length).fill(null);
    for (let i = period - 1; i < candles.length; i++) {
      const window = candles.slice(i - period + 1, i + 1);
      const profile = {};
      // Build volume profile
      for (const c of window) {
        const price = Math.round(c.close * 100) / 100;
        if (!profile[price]) profile[price] = 0;
        profile[price] += c.volume;
      }
      const prices = Object.keys(profile).map(Number).sort((a, b) => a - b);
      const volumes = prices.map(p => profile[p]);
      const totalVol = volumes.reduce((a, b) => a + b, 0);

      // POC: price with max volume
      let poc = prices[0], maxVol = 0;
      for (let j = 0; j < prices.length; j++) {
        if (volumes[j] > maxVol) { maxVol = volumes[j]; poc = prices[j]; }
      }

      // Value Area: 70% of volume around POC
      let vaVol = 0;
      let vaLow = poc, vaHigh = poc;
      let lowIdx = prices.indexOf(poc), highIdx = lowIdx;
      while (vaVol < totalVol * 0.7 && (lowIdx > 0 || highIdx < prices.length - 1)) {
        const expandLow = lowIdx > 0 ? volumes[lowIdx - 1] : 0;
        const expandHigh = highIdx < prices.length - 1 ? volumes[highIdx + 1] : 0;
        if (expandHigh >= expandLow && highIdx < prices.length - 1) {
          highIdx++; vaVol += volumes[highIdx]; vaHigh = prices[highIdx];
        } else if (lowIdx > 0) {
          lowIdx--; vaVol += volumes[lowIdx]; vaLow = prices[lowIdx];
        } else break;
      }

      result[i] = { poc, vaHigh, vaLow };
    }
    return result;
  }
}

export const featureBuilder = new FeatureBuilder();
