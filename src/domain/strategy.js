/**
 * Domain: Strategy templates — optimized for Walk-Forward.
 * Each strategy has ONLY 2-3 optimizable params (rest are fixed).
 * Rule: max 3 params per strategy to avoid overfitting.
 *
 * Features available from feature-builder:
 *   ema9, ema21, ema50, sma20, rsi14, atr14, adx14,
 *   macd, macdSignal, macdHist, bbMid, bbUpper, bbLower, bbWidth,
 *   vwap, momentum10, momentum21, stochK, stochD,
 *   rMax20, rMin20, roc12, roc21, williamsR14, obv,
 *   volumeSma20, volumeRatio, emaSlope9, emaSlope21
 */

export const STRATEGY_TEMPLATES = {
  // ==================== TREND FOLLOWING ====================
  ema_cross_rsi: {
    name: 'EMA Cross + RSI',
    category: 'trend',
    fixedParams: {},
    params: {
      fastEma: { type: 'int', min: 9, max: 21 },
      slowEma: { type: 'int', min: 21, max: 50 },
      rsiFilter: { type: 'float', min: 40, max: 55 },
    },
  },

  macd_bb_trend: {
    name: 'MACD + BB Trend',
    category: 'trend',
    fixedParams: {},
    params: {
      bbEntryFilter: { type: 'float', min: 0.0, max: 0.02 },
      stopAtrMult: { type: 'float', min: 1.0, max: 4.0 },
      tpAtrMult: { type: 'float', min: 1.5, max: 6.0 },
    },
  },

  adx_trend: {
    name: 'ADX Trend',
    category: 'trend',
    fixedParams: { trailingStopPct: 0.02 },
    params: {
      adxThresh: { type: 'float', min: 18, max: 35 },
      emaChoice: { type: 'int', min: 9, max: 50 },
      atrMult: { type: 'float', min: 1.0, max: 4.0 },
    },
  },

  // ==================== MEAN REVERSION ====================
  bb_reversion: {
    name: 'BB Reversion',
    category: 'reversion',
    fixedParams: {},
    params: {
      rsiOversold: { type: 'float', min: 20, max: 35 },
      rsiOverbought: { type: 'float', min: 65, max: 80 },
      atrStopMult: { type: 'float', min: 1.0, max: 3.0 },
    },
  },

  stoch_reversion: {
    name: 'Stochastic Reversion',
    category: 'reversion',
    fixedParams: {},
    params: {
      stochOversold: { type: 'float', min: 15, max: 30 },
      stochOverbought: { type: 'float', min: 70, max: 85 },
      rsiConfirm: { type: 'float', min: 40, max: 60 },
    },
  },

  rsi_vwap_reversion: {
    name: 'RSI + VWAP',
    category: 'reversion',
    fixedParams: {},
    params: {
      rsiOversold: { type: 'float', min: 20, max: 35 },
      vwapDevPct: { type: 'float', min: 0.003, max: 0.02 },
      atrStopMult: { type: 'float', min: 1.0, max: 3.0 },
    },
  },

  // ==================== BREAKOUT ====================
  donchian_breakout: {
    name: 'Donchian Breakout',
    category: 'breakout',
    fixedParams: {},
    params: {
      rsiMin: { type: 'float', min: 45, max: 55 },
      volumeMult: { type: 'float', min: 1.2, max: 3.0 },
      atrMult: { type: 'float', min: 1.0, max: 3.0 },
    },
  },

  bb_squeeze: {
    name: 'BB Squeeze',
    category: 'breakout',
    fixedParams: {},
    params: {
      squeezeThresh: { type: 'float', min: 0.02, max: 0.08 },
      momConfirm: { type: 'float', min: 0, max: 500 },
      atrMult: { type: 'float', min: 1.0, max: 3.0 },
    },
  },

  // ==================== VOLUME ====================
  obv_trend: {
    name: 'OBV Trend',
    category: 'volume',
    fixedParams: {},
    params: {
      emaChoice: { type: 'int', min: 9, max: 50 },
      volumeThresh: { type: 'float', min: 1.0, max: 2.0 },
      atrMult: { type: 'float', min: 1.0, max: 3.0 },
    },
  },

  // ==================== MOMENTUM ====================
  momentum_ema: {
    name: 'Momentum + EMA',
    category: 'momentum',
    fixedParams: { trailingStopPct: 0.02 },
    params: {
      momChoice: { type: 'int', min: 10, max: 21 },
      emaChoice: { type: 'int', min: 9, max: 50 },
      atrMult: { type: 'float', min: 1.0, max: 3.0 },
    },
  },

  roc_trend: {
    name: 'ROC Trend',
    category: 'momentum',
    fixedParams: {},
    params: {
      rocChoice: { type: 'int', min: 12, max: 21 },
      emaChoice: { type: 'int', min: 9, max: 50 },
      atrMult: { type: 'float', min: 1.0, max: 3.0 },
    },
  },
};

/**
 * Get all template keys.
 */
export function getTemplateKeys() {
  return Object.keys(STRATEGY_TEMPLATES);
}

/**
 * Get template by key.
 */
export function getTemplate(key) {
  return STRATEGY_TEMPLATES[key];
}

/**
 * Merge fixed + optimizable params into full param set.
 */
export function mergeParams(templateKey, optimizableParams) {
  const template = STRATEGY_TEMPLATES[templateKey];
  if (!template) return optimizableParams;
  return { ...template.fixedParams, ...optimizableParams };
}

/**
 * Map an optimizable EMA period value to the nearest available feature key.
 * Available: ema9, ema21, ema50
 */
function emaKey(period) {
  if (period <= 14) return 'ema9';
  if (period <= 35) return 'ema21';
  return 'ema50';
}

/**
 * Classify a strategy's market regime based on metrics.
 */
export function classifyRegime(metrics) {
  if (!metrics) return 'unknown';
  if (metrics.maxDrawdownPct > 0.25) return 'high_volatility';
  if (metrics.winRate > 0.6) return 'trending';
  if (metrics.winRate < 0.4) return 'mean_reverting';
  return 'balanced';
}
