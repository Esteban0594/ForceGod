/**
 * Domain: Strategy templates — Swing trading for profitability.
 * Focus: 3-10% moves over days/weeks. Minimal trades.
 * Max 2 optimizable params. Tight entries, wide targets.
 *
 * Features: ema9, ema21, ema50, sma20, rsi14, atr14, adx14,
 *   macd, macdSignal, macdHist, bbMid, bbUpper, bbLower, bbWidth,
 *   vwap, momentum10, momentum21, stochK, stochD,
 *   rMax20, rMin20, roc12, roc21, williamsR14, obv,
 *   volumeSma20, volumeRatio, emaSlope9, emaSlope21
 */

function emaKey(period) {
  if (period <= 14) return 'ema9';
  if (period <= 35) return 'ema21';
  return 'ema50';
}
export { emaKey };

export const STRATEGY_TEMPLATES = {
  // ==================== SWING REVERSION (buy dips, sell rips) ====================

  bb_rsi_swing: {
    name: 'BB + RSI Swing',
    category: 'reversion',
    fixedParams: { rsiPeriod: 14, atrPeriod: 14, trailingStopPct: 0.05, initialStopPct: 0.04 },
    params: {
      rsiOversold: { type: 'float', min: 15, max: 30 },
      rsiOverbought: { type: 'float', min: 70, max: 85 },
    },
  },

  stoch_swing: {
    name: 'Stochastic Swing',
    category: 'reversion',
    fixedParams: { stochKPeriod: 14, stochDPeriod: 3, atrPeriod: 14, trailingStopPct: 0.05, initialStopPct: 0.04 },
    params: {
      stochOversold: { type: 'float', min: 5, max: 20 },
      stochOverbought: { type: 'float', min: 80, max: 95 },
    },
  },

  // ==================== TREND FOLLOWING (catch big moves) ====================

  ema_cross_trend: {
    name: 'EMA Cross Trend',
    category: 'trend',
    fixedParams: { fastEma: 9, slowEma: 21, rsiPeriod: 14, atrPeriod: 14, trailingStopPct: 0.05, initialStopPct: 0.04 },
    params: {
      rsiConfirm: { type: 'float', min: 45, max: 55 },
      adxMin: { type: 'float', min: 15, max: 30 },
    },
  },

  macd_trend: {
    name: 'MACD Trend',
    category: 'trend',
    fixedParams: { atrPeriod: 14, trailingStopPct: 0.05, initialStopPct: 0.04 },
    params: {
      adxMin: { type: 'float', min: 15, max: 30 },
      volMin: { type: 'float', min: 0.8, max: 1.5 },
    },
  },

  adx_trend_follow: {
    name: 'ADX Trend Follow',
    category: 'trend',
    fixedParams: { adxPeriod: 14, atrPeriod: 14, trailingStopPct: 0.05, initialStopPct: 0.04 },
    params: {
      adxThresh: { type: 'float', min: 20, max: 40 },
      emaChoice: { type: 'int', min: 9, max: 50 },
    },
  },

  // ==================== BREAKOUT (momentum) ====================

  donchian_swing: {
    name: 'Donchian Breakout',
    category: 'breakout',
    fixedParams: { atrPeriod: 14, trailingStopPct: 0.05, initialStopPct: 0.04 },
    params: {
      donchianPeriod: { type: 'int', min: 20, max: 100 },
      volumeMult: { type: 'float', min: 1.0, max: 2.0 },
    },
  },

  // ==================== VOLUME MOMENTUM ====================

  obv_trend_swing: {
    name: 'OBV Trend Swing',
    category: 'volume',
    fixedParams: { obvEmaPeriod: 9, atrPeriod: 14, trailingStopPct: 0.05, initialStopPct: 0.04 },
    params: {
      emaChoice: { type: 'int', min: 9, max: 50 },
      volMult: { type: 'float', min: 1.0, max: 2.0 },
    },
  },
};

export function getTemplateKeys() { return Object.keys(STRATEGY_TEMPLATES); }
export function getTemplate(key) { return STRATEGY_TEMPLATES[key]; }

export function mergeParams(templateKey, optimizableParams) {
  const template = STRATEGY_TEMPLATES[templateKey];
  if (!template) return optimizableParams;
  return { ...template.fixedParams, ...optimizableParams };
}

export function classifyRegime(metrics) {
  if (!metrics) return 'unknown';
  if (metrics.maxDrawdownPct > 0.25) return 'high_volatility';
  if (metrics.winRate > 0.6) return 'trending';
  if (metrics.winRate < 0.4) return 'mean_reverting';
  return 'balanced';
}
