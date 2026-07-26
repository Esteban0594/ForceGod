/**
 * Infrastructure: Bybit REST client with retry, circuit breaker, and HMAC auth.
 */

import { request } from 'undici';
import crypto from 'node:crypto';
import { config } from '../../config/index.js';
import { logger } from '../../lib/logger.js';

const TIMEOUT_MS = 15_000;
const MAX_RETRIES = 3;
const RETRY_DELAY_MS = 1000;

export class BybitRest {
  constructor() {
    this.base = config.bybitBaseUrl;
    this.apiKey = config.bybitApiKey;
    this.apiSecret = config.bybitApiSecret;
    this.failCount = 0;
    this.circuitOpen = false;
    this.circuitResetMs = 60_000;
    this.lastFailTime = 0;
  }

  /**
   * Generate HMAC signature for authenticated requests.
   */
  _sign(timestamp, params) {
    if (!this.apiSecret) return null;
    const recvWindow = 5000;
    const signStr = `${timestamp}${this.apiKey}${recvWindow}${params}`;
    return crypto.createHmac('sha256', this.apiSecret).update(signStr).digest('hex');
  }

  async _get(path, params = {}, auth = false) {
    if (this.circuitOpen) {
      if (Date.now() - this.lastFailTime > this.circuitResetMs) {
        this.circuitOpen = false;
        this.failCount = 0;
      } else {
        throw new Error('Circuit breaker open — too many failures');
      }
    }

    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      try {
        const qs = new URLSearchParams(params).toString();
        const url = `${this.base}${path}${qs ? '?' + qs : ''}`;

        const headers = {};
        if (auth && this.apiKey) {
          const timestamp = Date.now().toString();
          const signature = this._sign(timestamp, qs);
          headers['X-BAPI-API-KEY'] = this.apiKey;
          headers['X-BAPI-SIGN'] = signature;
          headers['X-BAPI-TIMESTAMP'] = timestamp;
          headers['X-BAPI-RECV-WINDOW'] = '5000';
        }

        const res = await request(url, {
          method: 'GET',
          headers,
          headersTimeout: TIMEOUT_MS,
          bodyTimeout: TIMEOUT_MS,
        });
        const text = await res.body.text();
        let json;
        try { json = text ? JSON.parse(text) : {}; } catch { json = {}; }
        if (json.retCode && json.retCode !== 0) {
          throw new Error(`Bybit REST: ${json.retMsg || json.retCode}`);
        }
        this.failCount = 0;
        return json.result || {};
      } catch (err) {
        if (attempt === MAX_RETRIES) {
          this.failCount++;
          this.lastFailTime = Date.now();
          if (this.failCount >= 5) this.circuitOpen = true;
          throw err;
        }
        await sleep(RETRY_DELAY_MS * attempt);
      }
    }
  }

  async _post(path, body = {}, auth = true) {
    if (!auth || !this.apiKey) {
      throw new Error('Authentication required for POST requests');
    }

    if (this.circuitOpen) {
      if (Date.now() - this.lastFailTime > this.circuitResetMs) {
        this.circuitOpen = false;
        this.failCount = 0;
      } else {
        throw new Error('Circuit breaker open — too many failures');
      }
    }

    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      try {
        const bodyStr = JSON.stringify(body);
        const url = `${this.base}${path}`;
        const timestamp = Date.now().toString();
        const signStr = `${timestamp}${this.apiKey}5000${bodyStr}`;
        const signature = crypto.createHmac('sha256', this.apiSecret).update(signStr).digest('hex');

        const res = await request(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-BAPI-API-KEY': this.apiKey,
            'X-BAPI-SIGN': signature,
            'X-BAPI-TIMESTAMP': timestamp,
            'X-BAPI-RECV-WINDOW': '5000',
          },
          body: bodyStr,
          headersTimeout: TIMEOUT_MS,
          bodyTimeout: TIMEOUT_MS,
        });
        const text = await res.body.text();
        let json;
        try { json = text ? JSON.parse(text) : {}; } catch { json = {}; }
        if (json.retCode && json.retCode !== 0) {
          throw new Error(`Bybit REST: ${json.retMsg || json.retCode}`);
        }
        this.failCount = 0;
        return json.result || {};
      } catch (err) {
        if (attempt === MAX_RETRIES) {
          this.failCount++;
          this.lastFailTime = Date.now();
          if (this.failCount >= 5) this.circuitOpen = true;
          throw err;
        }
        await sleep(RETRY_DELAY_MS * attempt);
      }
    }
  }

  // ==================== PUBLIC ENDPOINTS ====================

  /**
   * Convert human-readable timeframe to Bybit V5 interval format.
   * Bybit uses: 1,3,5,15,30,60,120,240,360,720,D,W,M
   */
  _toBybitInterval(tf) {
    const map = {
      '1m': '1', '3m': '3', '5m': '5', '15m': '15', '30m': '30',
      '1h': '60', '2h': '120', '4h': '240', '6h': '360', '12h': '720',
      '1d': 'D', '1w': 'W', '1M': 'M',
      '60': '60', '120': '120', '240': '240', '360': '360', '720': '720',
      'D': 'D', 'W': 'W', 'M': 'M',
    };
    return map[tf] || tf;
  }

  async getKlines(symbol, interval, limit = 200, startTs = null, endTs = null) {
    const bybitInterval = this._toBybitInterval(interval);
    const params = { category: 'linear', symbol, interval: bybitInterval, limit };
    if (startTs) params.start = startTs;
    if (endTs) params.end = endTs;
    const result = await this._get('/v5/market/kline', params);
    const list = (result.list || []).reverse();
    return list.map(([ts, open, high, low, close, volume]) => ({
      ts: Number(ts) / 1000,
      open: Number(open),
      high: Number(high),
      low: Number(low),
      close: Number(close),
      volume: Number(volume),
    }));
  }

  async getFundingHistory(symbol, limit = 200) {
    const result = await this._get('/v5/market/funding/history', { category: 'linear', symbol, limit });
    const list = (result.list || []).reverse();
    return list.map((item) => ({
      ts: Number(item.fundingRateTimestamp) / 1000,
      rate: Number(item.fundingRate),
    }));
  }

  async getOpenInterest(symbol, intervalTime = '1h') {
    const result = await this._get('/v5/market/open-interest', {
      category: 'linear', symbol, intervalTime, limit: 200,
    });
    const list = (result.list || []).reverse();
    return list.map((item) => ({
      ts: Number(item.timestamp) / 1000,
      value: Number(item.openInterest),
    }));
  }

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

  async getTicker(symbol) {
    const result = await this._get('/v5/market/tickers', { category: 'linear', symbol });
    return result.list?.[0] || null;
  }

  async getInstrumentsInfo(symbol = null) {
    const params = { category: 'linear' };
    if (symbol) params.symbol = symbol;
    const result = await this._get('/v5/market/instruments-info', params);
    return result;
  }

  // ==================== PRIVATE ENDPOINTS (require API key) ====================

  async getWalletBalance(accountType = 'UNIFIED') {
    const result = await this._get('/v5/account/wallet-balance', { accountType }, true);
    return result.list || [];
  }

  async getPositionInfo(symbol = null) {
    const params = { category: 'linear', settleCoin: 'USDT' };
    if (symbol) { params.symbol = symbol; delete params.settleCoin; }
    const result = await this._get('/v5/position/list', params, true);
    return result.list || [];
  }

  async getOpenOrders(symbol = null) {
    const params = { category: 'linear', settleCoin: 'USDT' };
    if (symbol) { params.symbol = symbol; delete params.settleCoin; }
    const result = await this._get('/v5/order/realtime', params, true);
    return result.list || [];
  }

  async getTradeHistory(symbol = null, limit = 50) {
    const params = { category: 'linear', limit };
    if (symbol) { params.symbol = symbol; } else { params.settleCoin = 'USDT'; }
    const result = await this._get('/v5/execution/list', params, true);
    return result.list || [];
  }

  async placeOrder(params) {
    const body = {
      category: 'linear',
      symbol: params.symbol,
      side: params.side,
      orderType: params.orderType || 'Market',
      qty: params.qty,
    };
    if (params.price) body.price = params.price;
    if (params.stopLoss) body.stopLoss = params.stopLoss;
    if (params.takeProfit) body.takeProfit = params.takeProfit;
    if (params.timeInForce) body.timeInForce = params.timeInForce;

    return this._post('/v5/order/create', body, true);
  }

  async cancelOrder(symbol, orderId) {
    return this._post('/v5/order/cancel', {
      category: 'linear',
      symbol,
      orderId,
    }, true);
  }

  async cancelAllOrders(symbol) {
    return this._post('/v5/order/cancel-all', {
      category: 'linear',
      symbol,
    }, true);
  }

  async setLeverage(symbol, leverage) {
    return this._post('/v5/position/set-leverage', {
      category: 'linear',
      symbol,
      buyLeverage: String(leverage),
      sellLeverage: String(leverage),
    }, true);
  }

  async getServerTime() {
    const result = await this._get('/v5/market/time', {});
    return Number(result.timeSecond) * 1000;
  }

  /**
   * Test connection and API key validity.
   */
  async testConnection() {
    try {
      if (!this.apiKey) {
        return { connected: true, auth: false, msg: 'Public only (no API key)' };
      }
      const wallet = await this.getWalletBalance();
      return { connected: true, auth: true, wallets: wallet.length };
    } catch (err) {
      return { connected: false, auth: false, msg: err.message };
    }
  }
}

function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
