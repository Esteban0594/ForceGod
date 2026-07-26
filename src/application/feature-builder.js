/**
 * Application: FeatureBuilder — computes indicators and features per bar.
 * Uses domain/indicators for pure math, infrastructure/ for DB.
 */

import { query, bulkInsert, queryAll } from '../infrastructure/database.js';
import { config } from '../config/index.js';
import { logger } from '../lib/logger.js';
import {
  ema, sma, rsi, atr, adx, macd, bollingerBands, vwap, momentum,
  stochastic, cci, rollingStd, rollingMax, rollingMin, roc, williamsR,
  obv, emaSlope, trueRange, isNaN,
} from '../domain/indicators.js';

export class FeatureBuilder {
  async build(symbol, timeframe) {
    const candles = await this._loadCandles(symbol, timeframe);
    if (candles.length < 50) {
      logger.warn(`Features ${symbol} ${timeframe}: insufficient data (${candles.length})`);
      return 0;
    }

    const closes = candles.map(c => c.close);
    const highs = candles.map(c => c.high);
    const lows = candles.map(c => c.low);
    const opens = candles.map(c => c.open);
    const volumes = candles.map(c => c.volume);
    const timestamps = candles.map(c => c.ts);

    const rsi14 = rsi(closes, 14);
    const ema9 = ema(closes, 9);
    const ema21 = ema(closes, 21);
    const ema50 = ema(closes, 50);
    const sma20 = sma(closes, 20);
    const atr14 = atr(highs, lows, closes, 14);
    const adx14 = adx(highs, lows, closes, 14);
    const { macd: macdLine, signal: macdSignal, histogram: macdHist } = macd(closes);
    const { mid: bbMid, upper: bbUpper, lower: bbLower } = bollingerBands(closes, 20, 2);
    const vwapArr = vwap(highs, lows, closes, volumes);
    const mom10 = momentum(closes, 10);
    const mom21 = momentum(closes, 21);
    const { k: stochK, d: stochD } = stochastic(highs, lows, closes);
    const rMax20 = rollingMax(highs, 20);
    const rMin20 = rollingMin(lows, 20);
    const roc12 = roc(closes, 12);
    const roc21 = roc(closes, 21);
    const willR14 = williamsR(highs, lows, closes, 14);
    const obvArr = obv(closes, volumes);
    const emaSlope9 = emaSlope(ema9, 5);
    const emaSlope21 = emaSlope(ema21, 5);
    const bbWidth = bbUpper.map((u, i) => {
      if (isNaN(u) || isNaN(bbLower[i]) || isNaN(bbMid[i])) return NaN;
      return (u - bbLower[i]) / bbMid[i];
    });

    const fundingData = await this._loadFunding(symbol);
    const oiData = await this._loadOpenInterest(symbol);

    const rows = [];
    for (let i = 0; i < candles.length; i++) {
      const features = {
        open: opens[i], high: highs[i], low: lows[i], close: closes[i], volume: volumes[i],
        ema9: ema9[i], ema21: ema21[i], ema50: ema50[i],
        sma20: sma20[i],
        emaSlope9: emaSlope9[i], emaSlope21: emaSlope21[i],
        rsi14: rsi14[i] ?? null,
        macd: macdLine[i] ?? null, macdSignal: macdSignal[i] ?? null, macdHist: macdHist[i] ?? null,
        momentum10: mom10[i] ?? null, momentum21: mom21[i] ?? null,
        roc12: roc12[i] ?? null, roc21: roc21[i] ?? null,
        stochK: stochK[i] ?? null, stochD: stochD[i] ?? null,
        williamsR14: willR14[i] ?? null,
        adx14: adx14[i] ?? null,
        atr14: atr14[i],
        bbMid: bbMid[i], bbUpper: bbUpper[i], bbLower: bbLower[i], bbWidth: bbWidth[i],
        vwap: vwapArr[i], obv: obvArr[i],
        volumeSma20: sma(volumes, 20)[i],
        volumeRatio: i > 0 ? volumes[i] / (sma(volumes, 20)[i] || 1) : 1,
        rMax20: rMax20[i], rMin20: rMin20[i],
        fundingRate: nearest(fundingData, timestamps[i])?.rate || null,
        openInterest: nearest(oiData, timestamps[i])?.value || null,
        bodySize: Math.abs(closes[i] - opens[i]),
        upperWick: highs[i] - Math.max(closes[i], opens[i]),
        lowerWick: Math.min(closes[i], opens[i]) - lows[i],
        distEma9: closes[i] && ema9[i] ? (closes[i] - ema9[i]) / ema9[i] : null,
        distEma21: closes[i] && ema21[i] ? (closes[i] - ema21[i]) / ema21[i] : null,
        distEma50: closes[i] && ema50[i] ? (closes[i] - ema50[i]) / ema50[i] : null,
        distBbUpper: closes[i] && bbUpper[i] ? (closes[i] - bbUpper[i]) / bbUpper[i] : null,
        distBbLower: closes[i] && bbLower[i] ? (closes[i] - bbLower[i]) / bbLower[i] : null,
      };
      rows.push([symbol, timeframe, timestamps[i], JSON.stringify(features)]);
    }

    await bulkInsert('features', ['symbol', 'timeframe', 'ts', 'payload'], rows);
    logger.info(`Features ${symbol} ${timeframe}: ${candles.length} bars`);
    return candles.length;
  }

  async _loadCandles(symbol, timeframe) {
    return queryAll(
      `SELECT ts, open, high, low, close, volume
       FROM ohlcv WHERE symbol = $1 AND timeframe = $2
       ORDER BY ts ASC`,
      [symbol, timeframe]
    );
  }

  async _loadFunding(symbol) {
    return queryAll('SELECT ts, rate FROM funding WHERE symbol = $1 ORDER BY ts ASC', [symbol]);
  }

  async _loadOpenInterest(symbol) {
    return queryAll('SELECT ts, value FROM open_interest WHERE symbol = $1 ORDER BY ts ASC', [symbol]);
  }
}

function nearest(data, ts) {
  if (!data || data.length === 0) return null;
  let lo = 0, hi = data.length - 1;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (data[mid].ts < ts) lo = mid + 1; else hi = mid;
  }
  return data[lo];
}

export const featureBuilder = new FeatureBuilder();
