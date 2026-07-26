import { request } from 'undici';
import { config } from '../config/index.js';
import { logger } from '../lib/logger.js';

const BASE = config.bybitBaseUrl;
const TIMEOUT_MS = 15_000;

/**
 * Cliente REST Bybit v5 (público, sin auth).
 * Solo lectura de datos de mercado.
 */
export class BybitRest {
  constructor() {
    this.base = BASE;
  }

  async _get(path, params = {}) {
    const qs = new URLSearchParams(params).toString();
    const url = `${this.base}${path}${qs ? '?' + qs : ''}`;
    const res = await request(url, {
      method: 'GET',
      headersTimeout: TIMEOUT_MS,
      bodyTimeout: TIMEOUT_MS,
    });
    const text = await res.body.text();
    let json;
    try { json = text ? JSON.parse(text) : {}; } catch { json = {}; }
    if (json.retCode && json.retCode !== 0) {
      const err = new Error(`Bybit REST: ${json.retMsg || json.retCode}`);
      err.code = json.retCode;
      throw err;
    }
    return json.result || {};
  }

  /**
   * Descarga velas OHLCV.
   * @param {string} symbol - e.g. BTCUSDT
   * @param {string} interval - '1','5','15','60','240','D'
   * @param {number} limit - velas a descargar (máx 200)
   * @param {number} startTs - timestamp en segundos
   * @param {number} endTs - timestamp en segundos
   */
  async getKlines(symbol, interval, limit = 200, startTs = null, endTs = null) {
    const params = { category: 'linear', symbol, interval, limit };
    if (startTs) params.start = startTs;
    if (endTs) params.end = endTs;
    const result = await this._get('/v5/market/kline', params);
    const list = (result.list || []).reverse(); // Bybit devuelve más reciente primero
    return list.map(([ts, open, high, low, close, volume, turnover]) => ({
      ts: Number(ts) / 1000, // Bybit devuelve ms, convertir a segundos
      open: Number(open),
      high: Number(high),
      low: Number(low),
      close: Number(close),
      volume: Number(volume),
    }));
  }

  /**
   * Funding rate histórico.
   */
  async getFundingHistory(symbol, limit = 200) {
    const result = await this._get('/v5/market/funding/history', { category: 'linear', symbol, limit });
    const list = (result.list || []).reverse();
    return list.map((item) => ({
      ts: Number(item.fundingRateTimestamp) / 1000,
      rate: Number(item.fundingRate),
    }));
  }

  /**
   * Open Interest actual.
   */
  async getOpenInterest(symbol) {
    const result = await this._get('/v5/market/open-interest', { category: 'linear', symbol, intervalTime: '1h', limit: 200 });
    const list = (result.list || []).reverse();
    return list.map((item) => ({
      ts: Number(item.timestamp) / 1000,
      value: Number(item.openInterest),
    }));
  }

  /**
   * Trades recientes (taker buy/sell) como proxy de order flow.
   */
  async getRecentTrades(symbol, limit = 200) {
    const result = await this._get('/v5/market/recent-trade', { category: 'linear', symbol, limit });
    const list = (result.list || []).reverse();
    return list.map((item) => ({
      ts: Number(item.time) / 1000,
      side: item.side,
      qty: Number(item.size),
      price: Number(item.price),
    }));
  }

  /**
   * Ticker actual (precio + volumen 24h).
   */
  async getTicker(symbol) {
    const result = await this._get('/v5/market/tickers', { category: 'linear', symbol });
    return result.list?.[0] || null;
  }

  /**
   * Liquidaciones via WebSocket (no disponible en REST histórico).
   * Placeholder que retorna vacío — los datos llegan via WS.
   */
  async getLiquidations(symbol, limit = 200) {
    return [];
  }
}
