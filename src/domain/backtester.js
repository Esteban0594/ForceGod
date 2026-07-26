/**
 * Domain: Backtester — executes strategy over features.
 * Includes transaction costs (slippage + commission).
 * Zero DB dependency. Pure computation.
 */

import { STRATEGY_TEMPLATES, mergeParams } from './strategy.js';

const STARTING_EQUITY = 10_000;
const POSITION_SIZE_PCT = 0.95;
const SLIPPAGE_PCT = 0.0005;   // 0.05% slippage
const COMMISSION_PCT = 0.001;  // 0.1% commission (taker)

/**
 * Map an optimizable EMA period value to the nearest available feature key.
 */
function emaKey(period) {
  if (period <= 14) return 'ema9';
  if (period <= 35) return 'ema21';
  return 'ema50';
}

/**
 * Run a backtest over pre-loaded features.
 * @param {Object} strategy - { template, params } (optimizable params only)
 * @param {Object[]} features - array of feature objects with ts field
 * @returns {{ trades: Trade[], equity: number[] }}
 */
export function runBacktest(strategy, features) {
  if (!features || features.length < 50) return { trades: [], equity: [STARTING_EQUITY] };

  const template = STRATEGY_TEMPLATES[strategy.template];
  if (!template) return { trades: [], equity: [STARTING_EQUITY] };

  const fullParams = mergeParams(strategy.template, strategy.params);

  const trades = [];
  let position = null;
  let equity = STARTING_EQUITY;
  const equityCurve = [equity];

  for (let i = 1; i < features.length; i++) {
    const f = features[i];
    const prev = features[i - 1];

    if (position) {
      const exit = checkExit(position, f);
      if (exit) {
        const rawPnl = calcPnl(position, exit, position.positionSize);
        const exitCost = equity * (SLIPPAGE_PCT + COMMISSION_PCT) * POSITION_SIZE_PCT;
        const pnl = rawPnl - exitCost;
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
      } else if (position.trailingActive) {
        if (position.side === 'long' && f.close > position.trailing) {
          position.trailing = f.close * (1 - (fullParams.trailingStopPct || 0.01));
        } else if (position.side === 'short' && f.close < position.trailing) {
          position.trailing = f.close * (1 + (fullParams.trailingStopPct || 0.01));
        }
      }
    }

    if (!position) {
      const signal = checkEntry(strategy.template, fullParams, f, prev);
      if (signal) {
        const atrVal = f.atr14 || 0;
        const atrMult = fullParams.atrMult || fullParams.stopAtrMult || 2;
        const tpMult = fullParams.tpAtrMult || fullParams.atrMult || 2.5;
        const stopDistance = atrVal * atrMult;
        const tpDistance = atrVal * tpMult;

        const stopPrice = signal.side === 'long'
          ? f.close - stopDistance
          : f.close + stopDistance;
        const tpPrice = signal.side === 'long'
          ? f.close + tpDistance
          : f.close - tpDistance;

        const positionSize = equity * POSITION_SIZE_PCT;
        const entryCost = positionSize * (SLIPPAGE_PCT + COMMISSION_PCT);

        position = {
          side: signal.side,
          entry: f.close,
          entryTs: f.ts,
          entryIdx: i,
          stop: stopPrice,
          tp: tpPrice,
          trailing: null,
          trailingActive: !!fullParams.trailingStopPct,
          positionSize,
        };
        equity -= entryCost;
      }
    }
  }

  if (position) {
    const lastF = features[features.length - 1];
    const rawPnl = calcPnl(position, { price: lastF.close, reason: 'eod' }, position.positionSize);
    const exitCost = equity * (SLIPPAGE_PCT + COMMISSION_PCT) * POSITION_SIZE_PCT;
    const pnl = rawPnl - exitCost;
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

  return { trades, equity: equityCurve };
}

function checkEntry(templateKey, params, f, prev) {
  switch (templateKey) {
    case 'ema_cross_rsi': {
      const fast = f[emaKey(params.fastEma || 9)];
      const slow = f[emaKey(params.slowEma || 21)];
      const prevFast = prev[emaKey(params.fastEma || 9)];
      const prevSlow = prev[emaKey(params.slowEma || 21)];
      if (!fast || !slow || !prevFast || !prevSlow || f.rsi14 === null) return null;
      const thresh = params.rsiFilter || 45;
      if (prevFast <= prevSlow && fast > slow && f.rsi14 > thresh) return { side: 'long' };
      if (prevFast >= prevSlow && fast < slow && f.rsi14 < (100 - thresh)) return { side: 'short' };
      return null;
    }

    case 'macd_bb_trend': {
      if (f.macdHist === null || f.macdHist === undefined) return null;
      const bbFilter = params.bbEntryFilter || 0;
      if (prev.macdHist <= 0 && f.macdHist > 0 && f.close > f.bbUpper * (1 - bbFilter)) return { side: 'long' };
      if (prev.macdHist >= 0 && f.macdHist < 0 && f.close < f.bbLower * (1 + bbFilter)) return { side: 'short' };
      return null;
    }

    case 'adx_trend': {
      if (f.adx14 === null) return null;
      const emaVal = f[emaKey(params.emaChoice || 21)];
      if (!emaVal) return null;
      if (f.adx14 > (params.adxThresh || 25) && f.close > emaVal && f.emaSlope21 > 0) return { side: 'long' };
      if (f.adx14 > (params.adxThresh || 25) && f.close < emaVal && f.emaSlope21 < 0) return { side: 'short' };
      return null;
    }

    case 'bb_reversion': {
      if (f.rsi14 === null) return null;
      if (f.close < f.bbLower && f.rsi14 < (params.rsiOversold || 30)) return { side: 'long' };
      if (f.close > f.bbUpper && f.rsi14 > (params.rsiOverbought || 70)) return { side: 'short' };
      return null;
    }

    case 'stoch_reversion': {
      if (f.stochK === null || f.stochD === null) return null;
      if (f.stochK < (params.stochOversold || 20) && f.stochK > f.stochD && prev.stochK <= prev.stochD) return { side: 'long' };
      if (f.stochK > (params.stochOverbought || 80) && f.stochK < f.stochD && prev.stochK >= prev.stochD) return { side: 'short' };
      return null;
    }

    case 'rsi_vwap_reversion': {
      if (f.rsi14 === null || f.vwap === null) return null;
      const devPct = (f.close - f.vwap) / f.vwap;
      const thresh = params.vwapDevPct || 0.01;
      if (f.rsi14 < (params.rsiOversold || 30) && devPct < -thresh) return { side: 'long' };
      if (f.rsi14 > (100 - (params.rsiOversold || 30)) && devPct > thresh) return { side: 'short' };
      return null;
    }

    case 'donchian_breakout': {
      if (f.rMax20 === null || f.rMin20 === null) return null;
      const volSma = f.volumeSma20 || f.volume;
      const rsiMin = params.rsiMin || 50;
      if (f.close > f.rMax20 && f.volume > volSma * (params.volumeMult || 1.5) && f.rsi14 > rsiMin) return { side: 'long' };
      if (f.close < f.rMin20 && f.volume > volSma * (params.volumeMult || 1.5) && f.rsi14 < (100 - rsiMin)) return { side: 'short' };
      return null;
    }

    case 'bb_squeeze': {
      if (f.bbWidth === null) return null;
      const mom = params.momConfirm !== undefined ? (f.momentum10 > params.momConfirm ? 1 : -1) : (f.momentum10 > 0 ? 1 : -1);
      if (f.bbWidth < (params.squeezeThresh || 0.04) && mom > 0) return { side: 'long' };
      if (f.bbWidth < (params.squeezeThresh || 0.04) && mom < 0) return { side: 'short' };
      return null;
    }

    case 'obv_trend': {
      if (f.obv === null) return null;
      const emaVal = f[emaKey(params.emaChoice || 21)];
      if (!emaVal) return null;
      const volThresh = params.volumeThresh || 1.2;
      if (f.close > emaVal && f.volumeRatio > volThresh && f.obv > (prev.obv || 0)) return { side: 'long' };
      if (f.close < emaVal && f.volumeRatio > volThresh && f.obv < (prev.obv || 0)) return { side: 'short' };
      return null;
    }

    case 'momentum_ema': {
      const momVal = params.momChoice === 21 ? f.momentum21 : f.momentum10;
      const emaVal = f[emaKey(params.emaChoice || 21)];
      if (momVal === null || !emaVal) return null;
      const adxOk = f.adx14 !== null && f.adx14 > 18;
      if (momVal > 0 && f.close > emaVal && adxOk) return { side: 'long' };
      if (momVal < 0 && f.close < emaVal && adxOk) return { side: 'short' };
      return null;
    }

    case 'roc_trend': {
      const rocVal = params.rocChoice === 21 ? f.roc21 : f.roc12;
      const emaVal = f[emaKey(params.emaChoice || 21)];
      if (rocVal === null || !emaVal) return null;
      // Confluence: ROC + EMA + volume + ADX trend strength
      const adxOk = f.adx14 !== null && f.adx14 > 20;
      const volOk = f.volumeRatio > 1.0;
      if (rocVal > 0 && f.close > emaVal && adxOk && volOk) return { side: 'long' };
      if (rocVal < 0 && f.close < emaVal && adxOk && volOk) return { side: 'short' };
      return null;
    }

    default:
      return null;
  }
}

function checkExit(position, f) {
  if (position.side === 'long' && f.low <= position.stop) {
    return { price: position.stop, reason: 'stop_loss' };
  }
  if (position.side === 'short' && f.high >= position.stop) {
    return { price: position.stop, reason: 'stop_loss' };
  }
  if (position.side === 'long' && f.high >= position.tp) {
    return { price: position.tp, reason: 'take_profit' };
  }
  if (position.side === 'short' && f.low <= position.tp) {
    return { price: position.tp, reason: 'take_profit' };
  }
  if (position.trailingActive) {
    if (position.side === 'long' && f.close <= position.trailing) {
      return { price: f.close, reason: 'trailing_stop' };
    }
    if (position.side === 'short' && f.close >= position.trailing) {
      return { price: f.close, reason: 'trailing_stop' };
    }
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
