import { getDb } from '../db/index.js';
import { STRATEGY_TEMPLATES } from '../strategies/templates.js';

const STARTING_EQUITY = 10_000;

/**
 * Ejecuta una estrategia sobre features precalculadas.
 * Devuelve trades + equity curve.
 */
export class Backtester {
  constructor() {
    this.db = getDb();
  }

  /**
   * @param {Object} strategy - { template, name, params }
   * @param {string} symbol
   * @param {string} timeframe
   * @returns {{trades: Array, equity: Array, metrics: Object}}
   */
  run(strategy, symbol, timeframe, dataOverride = null) {
    const features = dataOverride || this._loadFeatures(symbol, timeframe);
    if (features.length < 100) return { trades: [], equity: [], metrics: null };

    const template = STRATEGY_TEMPLATES[strategy.template];
    if (!template) return { trades: [], equity: [], metrics: null };

    const trades = [];
    let position = null; // { side, entry, entryTs, entryIdx, stop, tp, trailing }
    let equity = STARTING_EQUITY;
    const equityCurve = [equity];

    for (let i = 1; i < features.length; i++) {
      const f = features[i];
      const prev = features[i - 1];

      // Check exit conditions if in position
      if (position) {
        const exit = this._checkExit(position, f, prev, i, equity);
        if (exit) {
          const pnl = this._calcPnl(position, exit);
          equity += pnl;
          trades.push({
            side: position.side,
            entry: position.entry,
            entryTs: position.entryTs,
            exit: exit.price,
            exitTs: f.ts,
            exitReason: exit.reason,
            pnl,
            equity,
          });
          position = null;
          equityCurve.push(equity);
        } else {
          // Update trailing stop
          if (position.trailing && position.trailingActive) {
            const move = (f.close - position.trailing) / position.trailing;
            if (position.side === 'long' && f.close > position.trailing) {
              position.trailing = f.close - (f.close * strategy.params.trailingStopPct || 0.01);
            } else if (position.side === 'short' && f.close < position.trailing) {
              position.trailing = f.close + (f.close * strategy.params.trailingStopPct || 0.01);
            }
          }
        }
      }

      // Check entry conditions if not in position
      if (!position) {
        const signal = this._checkEntry(strategy, template, f, prev, i);
        if (signal) {
          const atrVal = f[`atr${strategy.params.atrPeriod || 14}`] || f.atr14 || 0;
          const stopPrice = signal.side === 'long'
            ? f.close - (atrVal * (strategy.params.stopAtrMult || 2))
            : f.close + (atrVal * (strategy.params.stopAtrMult || 2));
          const tpPrice = signal.side === 'long'
            ? f.close + (atrVal * (strategy.params.tpAtrMult || 2))
            : f.close - (atrVal * (strategy.params.tpAtrMult || 2));

          position = {
            side: signal.side,
            entry: f.close,
            entryTs: f.ts,
            entryIdx: i,
            stop: stopPrice,
            tp: tpPrice,
            trailing: null,
            trailingActive: !!strategy.params.trailingStopPct,
          };
        }
      }
    }

    // Close any open position at end
    if (position) {
      const lastF = features[features.length - 1];
      const pnl = this._calcPnl(position, { price: lastF.close, reason: 'eod' });
      equity += pnl;
      trades.push({
        side: position.side,
        entry: position.entry,
        entryTs: position.entryTs,
        exit: lastF.close,
        exitTs: lastF.ts,
        exitReason: 'eod',
        pnl,
        equity,
      });
      equityCurve.push(equity);
    }

    return { trades, equity: equityCurve, metrics: null };
  }

  _checkEntry(strategy, template, f, prev, i) {
    const p = strategy.params;
    const t = strategy.template;

    switch (t) {
      case 'ema_cross_rsi': {
        const fast = f[`ema${p.fastEma}`], slow = f[`ema${p.slowEma}`];
        const prevFast = prev[`ema${p.fastEma}`], prevSlow = prev[`ema${p.slowEma}`];
        const rsiVal = f[`rsi${p.rsiPeriod}`];
        if (!fast || !slow || !prevFast || !prevSlow || rsiVal === null) return null;
        if (prevFast <= prevSlow && fast > slow && rsiVal > p.rsiLongThresh) return { side: 'long' };
        if (prevFast >= prevSlow && fast < slow && rsiVal < p.rsiShortThresh) return { side: 'short' };
        return null;
      }

      case 'macd_bb_trend': {
        if (f.macdHist === null || f.macdHist === undefined) return null;
        if (prev.macdHist <= 0 && f.macdHist > 0 && f.close > f.bbUpper) return { side: 'long' };
        if (prev.macdHist >= 0 && f.macdHist < 0 && f.close < f.bbLower) return { side: 'short' };
        return null;
      }

      case 'adx_trend': {
        if (f.adx14 === null || f[`ema${p.emaPeriod}`] === null) return null;
        if (f.adx14 > p.adxThresh && f.close > f[`ema${p.emaPeriod}`] && f.emaSlope21 > 0) return { side: 'long' };
        if (f.adx14 > p.adxThresh && f.close < f[`ema${p.emaPeriod}`] && f.emaSlope21 < 0) return { side: 'short' };
        return null;
      }

      case 'bb_reversion': {
        if (f[`rsi${p.rsiPeriod}`] === null) return null;
        if (f.close < f.bbLower && f[`rsi${p.rsiPeriod}`] < p.rsiOversold) return { side: 'long' };
        if (f.close > f.bbUpper && f[`rsi${p.rsiPeriod}`] > p.rsiOverbought) return { side: 'short' };
        return null;
      }

      case 'stoch_reversion': {
        if (f.stochK === null || f.stochD === null) return null;
        if (f.stochK < p.stochOversold && f.stochK > f.stochD && prev.stochK <= prev.stochD) return { side: 'long' };
        if (f.stochK > p.stochOverbought && f.stochK < f.stochD && prev.stochK >= prev.stochD) return { side: 'short' };
        return null;
      }

      case 'rsi_vwap_reversion': {
        if (f[`rsi${p.rsiPeriod}`] === null || f.vwap === null) return null;
        const devPct = (f.close - f.vwap) / f.vwap;
        if (f[`rsi${p.rsiPeriod}`] < p.rsiOversold && devPct < -p.vwapDevPct) return { side: 'long' };
        if (f[`rsi${p.rsiPeriod}`] > p.rsiOverbought && devPct > p.vwapDevPct) return { side: 'short' };
        return null;
      }

      case 'donchian_breakout': {
        if (f.rMax20 === null || f.rMin20 === null) return null;
        const volSma = f.volumeSma20 || f.volume;
        if (f.close > f.rMax20 && f.volume > volSma * p.volumeMult) return { side: 'long' };
        if (f.close < f.rMin20 && f.volume > volSma * p.volumeMult) return { side: 'short' };
        return null;
      }

      case 'bb_squeeze': {
        if (f.bbWidth === null) return null;
        if (f.bbWidth < p.squeezeThresh && f.macdHist > 0) return { side: 'long' };
        if (f.bbWidth < p.squeezeThresh && f.macdHist < 0) return { side: 'short' };
        return null;
      }

      case 'obv_trend': {
        if (f.obv === null || f[`ema${p.emaPeriod}`] === null) return null;
        const obvEma = f.obv; // simplificado
        if (f.close > f[`ema${p.emaPeriod}`] && f.obv > (prev.obv || 0) * 1.01) return { side: 'long' };
        if (f.close < f[`ema${p.emaPeriod}`] && f.obv < (prev.obv || 0) * 0.99) return { side: 'short' };
        return null;
      }

      case 'funding_divergence': {
        if (f.fundingRate === null || f[`rsi${p.rsiPeriod}`] === null) return null;
        if (f.fundingRate < -p.fundingThresh && f[`rsi${p.rsiPeriod}`] < p.rsiExtreme) return { side: 'long' };
        if (f.fundingRate > p.fundingThresh && f[`rsi${p.rsiPeriod}`] > 100 - p.rsiExtreme) return { side: 'short' };
        return null;
      }

      case 'momentum_ema': {
        if (f[`momentum${p.momentumPeriod}`] === null || f[`ema${p.emaPeriod}`] === null) return null;
        if (f[`momentum${p.momentumPeriod}`] > p.momentumThresh && f.close > f[`ema${p.emaPeriod}`]) return { side: 'long' };
        if (f[`momentum${p.momentumPeriod}`] < -p.momentumThresh && f.close < f[`ema${p.emaPeriod}`]) return { side: 'short' };
        return null;
      }

      case 'roc_trend': {
        if (f[`roc${p.rocPeriod}`] === null || f[`ema${p.emaPeriod}`] === null) return null;
        if (f[`roc${p.rocPeriod}`] > p.rocThresh && f.close > f[`ema${p.emaPeriod}`]) return { side: 'long' };
        if (f[`roc${p.rocPeriod}`] < -p.rocThresh && f.close < f[`ema${p.emaPeriod}`]) return { side: 'short' };
        return null;
      }

      case 'poc_rejection': {
        if (f.poc === null || f[`rsi${p.rsiPeriod}`] === null) return null;
        const devPct = (f.close - f.poc) / f.poc;
        if (Math.abs(devPct) < p.pocDevPct && f[`rsi${p.rsiPeriod}`] < p.rsiOversold) return { side: 'long' };
        if (Math.abs(devPct) < p.pocDevPct && f[`rsi${p.rsiPeriod}`] > p.rsiOverbought) return { side: 'short' };
        return null;
      }

      case 'liquidation_cascade': {
        if (f.liqSellRecent === null && f.liqBuyRecent === null) return null;
        const liqSum = f.liqSellRecent + f.liqBuyRecent;
        if (f.liqSellRecent > f.liqBuyRecent * p.liqThreshMult) return { side: 'short' };
        if (f.liqBuyRecent > f.liqSellRecent * p.liqThreshMult) return { side: 'long' };
        return null;
      }

      default:
        return null;
    }
  }

  _checkExit(position, f, prev, i, equity) {
    // Stop loss
    if (position.side === 'long' && f.low <= position.stop) {
      return { price: position.stop, reason: 'stop_loss' };
    }
    if (position.side === 'short' && f.high >= position.stop) {
      return { price: position.stop, reason: 'stop_loss' };
    }

    // Take profit
    if (position.side === 'long' && f.high >= position.tp) {
      return { price: position.tp, reason: 'take_profit' };
    }
    if (position.side === 'short' && f.low <= position.tp) {
      return { price: position.tp, reason: 'take_profit' };
    }

    // Trailing stop
    if (position.trailing && position.trailingActive) {
      if (position.side === 'long' && f.close <= position.trailing) {
        return { price: f.close, reason: 'trailing_stop' };
      }
      if (position.side === 'short' && f.close >= position.trailing) {
        return { price: f.close, reason: 'trailing_stop' };
      }
    }

    return null;
  }

  _calcPnl(position, exit) {
    const size = 1.0; // tamaño fijo por simplicidad
    if (position.side === 'long') {
      return (exit.price - position.entry) / position.entry * size * 100;
    } else {
      return (position.entry - exit.price) / position.entry * size * 100;
    }
  }

  _loadFeatures(symbol, timeframe) {
    const rows = this.db.prepare(`
      SELECT ts, payload FROM features
      WHERE symbol = ? AND timeframe = ?
      ORDER BY ts ASC
    `).all(symbol, timeframe);
    return rows.map(r => {
      const p = JSON.parse(r.payload);
      p.ts = r.ts;
      return p;
    });
  }
}

export const backtester = new Backtester();
