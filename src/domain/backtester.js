/**
 * Domain: Backtester — Regime-aware swing trading.
 * Designed for crypto perpetuals with 5-10x leverage potential.
 *
 * Key design:
 * - Only trade when ADX > threshold (trending market)
 * - Wide trailing stops (5%) to survive crypto volatility
 * - No fixed TP — let winners run until trailing stop
 * - Cooldown 48 bars to avoid overtrading
 * - Volume confirmation required
 * - Emergency exit at -8% from entry
 */

import { STRATEGY_TEMPLATES, mergeParams, emaKey } from './strategy.js';

const STARTING_EQUITY = 10_000;
const POSITION_SIZE_PCT = 0.95;
const SLIPPAGE_PCT = 0.0005;
const COMMISSION_PCT = 0.001;
const COOLDOWN_BARS = 24;
const EMERGENCY_STOP_PCT = 0.08;

export function runBacktest(strategy, features) {
  if (!features || features.length < 50) return { trades: [], equity: [STARTING_EQUITY] };

  const template = STRATEGY_TEMPLATES[strategy.template];
  if (!template) return { trades: [], equity: [STARTING_EQUITY] };

  const fullParams = mergeParams(strategy.template, strategy.params);

  const trades = [];
  let position = null;
  let equity = STARTING_EQUITY;
  const equityCurve = [equity];
  let lastEntryBar = -COOLDOWN_BARS;

  for (let i = 1; i < features.length; i++) {
    const f = features[i];
    const prev = features[i - 1];

    if (position) {
      // Update trailing stop — only ratchet in profit direction
      if (position.side === 'long' && f.close > position.highestPrice) {
        position.highestPrice = f.close;
        const newStop = f.close * (1 - (fullParams.trailingStopPct || 0.05));
        if (newStop > position.trailing) position.trailing = newStop;
      } else if (position.side === 'short' && f.close < position.lowestPrice) {
        position.lowestPrice = f.close;
        const newStop = f.close * (1 + (fullParams.trailingStopPct || 0.05));
        if (newStop < position.trailing) position.trailing = newStop;
      }

      // Emergency stop at fixed % from entry
      const movePct = position.side === 'long'
        ? (f.close - position.entry) / position.entry
        : (position.entry - f.close) / position.entry;
      if (movePct <= -EMERGENCY_STOP_PCT) {
        const exitPrice = position.side === 'long' ? f.close : f.close;
        const rawPnl = calcPnl(position, { price: exitPrice, reason: 'emergency' }, position.positionSize);
        const exitCost = position.positionSize * (SLIPPAGE_PCT + COMMISSION_PCT);
        equity += rawPnl - exitCost;
        trades.push(makeTrade(position, exitPrice, f.ts, 'emergency_stop', rawPnl - exitCost, equity));
        position = null;
        equityCurve.push(equity);
        continue;
      }

      // Check trailing stop
      const exit = checkExit(position, f);
      if (exit) {
        const rawPnl = calcPnl(position, exit, position.positionSize);
        const exitCost = position.positionSize * (SLIPPAGE_PCT + COMMISSION_PCT);
        const pnl = rawPnl - exitCost;
        equity += pnl;
        trades.push(makeTrade(position, exit.price, f.ts, exit.reason, pnl, equity));
        position = null;
        equityCurve.push(equity);
      }
    }

    if (!position && (i - lastEntryBar) >= COOLDOWN_BARS) {
      const signal = checkEntry(strategy.template, fullParams, f, prev);
      if (signal) {
        const positionSize = equity * POSITION_SIZE_PCT;
        const entryCost = positionSize * (SLIPPAGE_PCT + COMMISSION_PCT);

        const initialStop = signal.side === 'long'
          ? f.close * (1 - (fullParams.initialStopPct || 0.04))
          : f.close * (1 + (fullParams.initialStopPct || 0.04));

        position = {
          side: signal.side,
          entry: f.close,
          entryTs: f.ts,
          entryIdx: i,
          trailing: initialStop,
          highestPrice: f.close,
          lowestPrice: f.close,
          positionSize,
        };
        equity -= entryCost;
        lastEntryBar = i;
      }
    }
  }

  if (position) {
    const lastF = features[features.length - 1];
    const rawPnl = calcPnl(position, { price: lastF.close, reason: 'eod' }, position.positionSize);
    const exitCost = position.positionSize * (SLIPPAGE_PCT + COMMISSION_PCT);
    const pnl = rawPnl - exitCost;
    equity += pnl;
    trades.push(makeTrade(position, lastF.close, lastF.ts, 'eod', pnl, equity));
    equityCurve.push(equity);
  }

  return { trades, equity: equityCurve };
}

function makeTrade(position, exitPrice, exitTs, reason, pnl, equity) {
  return {
    side: position.side,
    entry: position.entry,
    entryTs: position.entryTs,
    exit: exitPrice,
    exitTs,
    exitReason: reason,
    pnl,
    equity,
  };
}

function checkEntry(templateKey, params, f, prev) {
  // Market regime filter: only trade when trending
  const adxOk = f.adx14 !== null && f.adx14 > 18;
  const volOk = f.volumeRatio !== null && f.volumeRatio > 0.7;
  if (!adxOk || !volOk) return null;

  switch (templateKey) {
    case 'bb_rsi_swing': {
      if (f.rsi14 === null || f.bbLower === null || f.bbUpper === null) return null;
      const oversold = params.rsiOversold || 25;
      const overbought = params.rsiOverbought || 75;
      if (f.close <= f.bbLower && f.rsi14 < oversold) return { side: 'long' };
      if (f.close >= f.bbUpper && f.rsi14 > overbought) return { side: 'short' };
      return null;
    }

    case 'stoch_swing': {
      if (f.stochK === null || f.stochD === null) return null;
      const oversold = params.stochOversold || 15;
      const overbought = params.stochOverbought || 85;
      if (f.stochK < oversold && f.stochK > f.stochD && prev.stochK <= prev.stochD) return { side: 'long' };
      if (f.stochK > overbought && f.stochK < f.stochD && prev.stochK >= prev.stochD) return { side: 'short' };
      return null;
    }

    case 'ema_cross_trend': {
      if (!f.ema9 || !f.ema21 || f.rsi14 === null) return null;
      const rsiConfirm = params.rsiConfirm || 50;
      if (prev.ema9 <= prev.ema21 && f.ema9 > f.ema21 && f.rsi14 > rsiConfirm) return { side: 'long' };
      if (prev.ema9 >= prev.ema21 && f.ema9 < f.ema21 && f.rsi14 < (100 - rsiConfirm)) return { side: 'short' };
      return null;
    }

    case 'macd_trend': {
      if (f.macdHist === null) return null;
      if (prev.macdHist <= 0 && f.macdHist > 0) return { side: 'long' };
      if (prev.macdHist >= 0 && f.macdHist < 0) return { side: 'short' };
      return null;
    }

    case 'adx_trend_follow': {
      if (f.adx14 === null) return null;
      const emaVal = f[emaKey(params.emaChoice || 21)];
      if (!emaVal) return null;
      const thresh = params.adxThresh || 25;
      if (f.adx14 < thresh) return null;
      if (f.close > emaVal && f.emaSlope21 > 0) return { side: 'long' };
      if (f.close < emaVal && f.emaSlope21 < 0) return { side: 'short' };
      return null;
    }

    case 'donchian_swing': {
      if (f.rMax20 === null || f.rMin20 === null) return null;
      const lookback = params.donchianPeriod || 50;
      const rMax = f[`rMax${lookback}`] || f.rMax20;
      const rMin = f[`rMin${lookback}`] || f.rMin20;
      const volSma = f.volumeSma20 || f.volume;
      const volMult = params.volumeMult || 1.2;
      if (f.close > rMax && f.volume > volSma * volMult) return { side: 'long' };
      if (f.close < rMin && f.volume > volSma * volMult) return { side: 'short' };
      return null;
    }

    case 'obv_trend_swing': {
      if (f.obv === null) return null;
      const emaVal = f[emaKey(params.emaChoice || 21)];
      if (!emaVal) return null;
      const volMult = params.volMult || 1.2;
      if (f.volumeRatio < volMult) return null;
      if (f.close > emaVal && f.obv > (prev.obv || 0)) return { side: 'long' };
      if (f.close < emaVal && f.obv < (prev.obv || 0)) return { side: 'short' };
      return null;
    }

    default:
      return null;
  }
}

function checkExit(position, f) {
  if (position.side === 'long' && f.low <= position.trailing) {
    return { price: position.trailing, reason: 'trailing_stop' };
  }
  if (position.side === 'short' && f.high >= position.trailing) {
    return { price: position.trailing, reason: 'trailing_stop' };
  }
  return null;
}

function calcPnl(position, exit, size) {
  if (position.side === 'long') {
    return ((exit.price - position.entry) / position.entry) * size;
  } else {
    return ((position.entry - exit.price) / position.entry) * size;
  }
}
