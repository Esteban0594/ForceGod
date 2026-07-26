import WebSocket from 'ws';
import { getDb, TIMEFRAME_SECONDS } from '../db/index.js';
import { config } from '../config/index.js';
import { logger } from '../lib/logger.js';

/**
 * Sincronización en tiempo real vía WebSocket Bybit v5.
 * Suscribe a kline (velas) para todos los símbolos.
 */
export class BybitWebSocket {
  constructor() {
    this.ws = null;
    this.connected = false;
    this.db = getDb();
    this.symbols = config.symbols;
    this.timeframes = config.collectTimeframes;
    this.reconnectDelay = 5000;
    this.pingInterval = null;
  }

  connect() {
    const url = config.bybitWsUrl;
    logger.info('WS conectando...', { url });

    this.ws = new WebSocket(url);

    this.ws.on('open', () => {
      this.connected = true;
      logger.info('WS conectado');
      this._subscribe();
      this._startPing();
    });

    this.ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString());
        if (msg.op === 'pong') return;
        if (msg.topic) this._handleMessage(msg);
      } catch (err) {
        logger.debug('WS message error', { err: err.message });
      }
    });

    this.ws.on('close', () => {
      this.connected = false;
      this._stopPing();
      logger.warn('WS desconectado, reintentando en 5s...');
      setTimeout(() => this.connect(), this.reconnectDelay);
    });

    this.ws.on('error', (err) => {
      logger.error('WS error', { err: err.message });
    });
  }

  _subscribe() {
    const topics = [];
    for (const symbol of this.symbols) {
      for (const tf of this.timeframes) {
        const interval = this._tfToWsInterval(tf);
        topics.push(`kline.${interval}.${symbol}`);
      }
      topics.push(`ticker.${symbol}`);
      topics.push(`liquidation.${symbol}`);
    }

    // Bybit permite max 10 suscripciones por mensaje
    for (let i = 0; i < topics.length; i += 10) {
      const batch = topics.slice(i, i + 10);
      this.ws.send(JSON.stringify({ op: 'subscribe', args: batch }));
    }
    logger.info(`WS suscrito a ${topics.length} topics`);
  }

  _handleMessage(msg) {
    const { topic, data } = msg;
    if (!data || data.length === 0) return;

    const parts = topic.split('.');
    const type = parts[0];
    const symbol = parts[parts.length - 1];

    switch (type) {
      case 'kline':
        this._handleKline(symbol, data[0]);
        break;
      case 'ticker':
        // Solo para sincronización de precio actual, no almacenamos
        break;
      case 'liquidation':
        this._handleLiquidation(symbol, data[0]);
        break;
    }
  }

  _handleKline(symbol, candle) {
    const tf = this._wsIntervalToTf(candle.interval);
    if (!tf) return;

    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO ohlcv (symbol, timeframe, ts, open, high, low, close, volume)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      symbol, tf,
      Math.floor(candle.start / 1000), // Bybit devuelve ms
      candle.open, candle.high, candle.low, candle.close, candle.volume
    );
  }

  _handleLiquidation(symbol, liq) {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO liquidations (symbol, ts, side, qty, price)
      VALUES (?, ?, ?, ?, ?)
    `);
    stmt.run(symbol, Math.floor(liq.updatedTime / 1000), liq.side, liq.size, liq.price);
  }

  _startPing() {
    this.pingInterval = setInterval(() => {
      if (this.connected) this.ws.send(JSON.stringify({ op: 'ping' }));
    }, 20000);
  }

  _stopPing() {
    if (this.pingInterval) { clearInterval(this.pingInterval); this.pingInterval = null; }
  }

  _tfToWsInterval(tf) {
    const map = { '1m': '1', '5m': '5', '15m': '15', '1h': '60', '4h': '240', '1d': 'D' };
    return map[tf] || '60';
  }

  _wsIntervalToTf(interval) {
    const map = { '1': '1m', '5': '5m', '15': '15m', '60': '1h', '240': '4h', 'D': '1d' };
    return map[interval] || null;
  }

  disconnect() {
    this._stopPing();
    if (this.ws) this.ws.close();
  }
}

export const wsClient = new BybitWebSocket();
