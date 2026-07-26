/**
 * Domain: Strategy templates, generation, mutation, crossover.
 * Zero dependencies — pure domain logic.
 */

export const STRATEGY_TEMPLATES = {
  // ==================== TREND FOLLOWING ====================
  ema_cross_rsi: {
    name: 'EMA Cross + RSI Filter',
    category: 'trend',
    params: {
      fastEma: { type: 'int', min: 9, max: 9 },
      slowEma: { type: 'int', min: 21, max: 50 },
      rsiPeriod: { type: 'int', min: 14, max: 14 },
      rsiLongThresh: { type: 'float', min: 40, max: 60 },
      rsiShortThresh: { type: 'float', min: 40, max: 60 },
      atrPeriod: { type: 'int', min: 14, max: 14 },
      stopAtrMult: { type: 'float', min: 1.0, max: 3.0 },
      tpAtrMult: { type: 'float', min: 1.0, max: 5.0 },
    },
  },

  macd_bb_trend: {
    name: 'MACD + Bollinger Trend',
    category: 'trend',
    params: {
      macdFast: { type: 'int', min: 8, max: 20 },
      macdSlow: { type: 'int', min: 21, max: 50 },
      macdSignal: { type: 'int', min: 5, max: 15 },
      bbPeriod: { type: 'int', min: 10, max: 30 },
      bbStdDev: { type: 'float', min: 1.5, max: 3.0 },
      atrPeriod: { type: 'int', min: 7, max: 21 },
      stopAtrMult: { type: 'float', min: 1.0, max: 3.0 },
      tpAtrMult: { type: 'float', min: 1.0, max: 5.0 },
    },
  },

  adx_trend: {
    name: 'ADX Trend Following',
    category: 'trend',
    params: {
      adxPeriod: { type: 'int', min: 14, max: 14 },
      adxThresh: { type: 'float', min: 20, max: 40 },
      emaPeriod: { type: 'int', min: 21, max: 50 },
      atrPeriod: { type: 'int', min: 14, max: 14 },
      stopAtrMult: { type: 'float', min: 1.0, max: 3.0 },
      tpAtrMult: { type: 'float', min: 1.0, max: 5.0 },
      trailingStopPct: { type: 'float', min: 0.005, max: 0.03 },
    },
  },

  // ==================== MEAN REVERSION ====================
  bb_reversion: {
    name: 'Bollinger Band Reversion',
    category: 'reversion',
    params: {
      bbPeriod: { type: 'int', min: 20, max: 20 },
      bbStdDev: { type: 'float', min: 2.0, max: 2.0 },
      rsiPeriod: { type: 'int', min: 14, max: 14 },
      rsiOversold: { type: 'float', min: 20, max: 35 },
      rsiOverbought: { type: 'float', min: 65, max: 80 },
      atrPeriod: { type: 'int', min: 14, max: 14 },
      stopAtrMult: { type: 'float', min: 0.5, max: 2.0 },
      tpAtrMult: { type: 'float', min: 0.5, max: 2.0 },
    },
  },

  stoch_reversion: {
    name: 'Stochastic Reversion',
    category: 'reversion',
    params: {
      stochKPeriod: { type: 'int', min: 14, max: 14 },
      stochDPeriod: { type: 'int', min: 3, max: 3 },
      stochOversold: { type: 'float', min: 15, max: 30 },
      stochOverbought: { type: 'float', min: 70, max: 85 },
      rsiPeriod: { type: 'int', min: 14, max: 14 },
      atrPeriod: { type: 'int', min: 14, max: 14 },
      stopAtrMult: { type: 'float', min: 0.5, max: 2.0 },
      tpAtrMult: { type: 'float', min: 0.5, max: 2.0 },
    },
  },

  rsi_vwap_reversion: {
    name: 'RSI + VWAP Reversion',
    category: 'reversion',
    params: {
      rsiPeriod: { type: 'int', min: 14, max: 14 },
      rsiOversold: { type: 'float', min: 20, max: 35 },
      rsiOverbought: { type: 'float', min: 65, max: 80 },
      vwapDevPct: { type: 'float', min: 0.005, max: 0.03 },
      atrPeriod: { type: 'int', min: 14, max: 14 },
      stopAtrMult: { type: 'float', min: 0.5, max: 2.0 },
      tpAtrMult: { type: 'float', min: 0.5, max: 2.0 },
    },
  },

  // ==================== VOLATILITY BREAKOUT ====================
  donchian_breakout: {
    name: 'Donchian Breakout',
    category: 'breakout',
    params: {
      donchianPeriod: { type: 'int', min: 20, max: 50 },
      volumeMult: { type: 'float', min: 1.0, max: 3.0 },
      rsiPeriod: { type: 'int', min: 14, max: 14 },
      atrPeriod: { type: 'int', min: 14, max: 14 },
      stopAtrMult: { type: 'float', min: 1.0, max: 3.0 },
      tpAtrMult: { type: 'float', min: 1.0, max: 5.0 },
    },
  },

  bb_squeeze: {
    name: 'Bollinger Squeeze Breakout',
    category: 'breakout',
    params: {
      bbPeriod: { type: 'int', min: 20, max: 20 },
      bbStdDev: { type: 'float', min: 2.0, max: 2.0 },
      squeezeThresh: { type: 'float', min: 0.02, max: 0.08 },
      momentumPeriod: { type: 'int', min: 10, max: 21 },
      atrPeriod: { type: 'int', min: 14, max: 14 },
      stopAtrMult: { type: 'float', min: 1.0, max: 3.0 },
      tpAtrMult: { type: 'float', min: 1.0, max: 5.0 },
    },
  },

  // ==================== VOLUME / ORDER FLOW ====================
  obv_trend: {
    name: 'OBV Trend + EMA',
    category: 'volume',
    params: {
      emaPeriod: { type: 'int', min: 21, max: 50 },
      obvEmaPeriod: { type: 'int', min: 9, max: 9 },
      volumeMult: { type: 'float', min: 1.0, max: 3.0 },
      atrPeriod: { type: 'int', min: 14, max: 14 },
      stopAtrMult: { type: 'float', min: 1.0, max: 3.0 },
      tpAtrMult: { type: 'float', min: 1.0, max: 5.0 },
    },
  },

  funding_divergence: {
    name: 'Funding Rate Divergence',
    category: 'sentiment',
    params: {
      fundingThresh: { type: 'float', min: -0.001, max: 0.001 },
      rsiPeriod: { type: 'int', min: 14, max: 14 },
      rsiExtreme: { type: 'float', min: 25, max: 40 },
      atrPeriod: { type: 'int', min: 14, max: 14 },
      stopAtrMult: { type: 'float', min: 1.0, max: 3.0 },
      tpAtrMult: { type: 'float', min: 1.0, max: 5.0 },
    },
  },

  // ==================== MOMENTUM ====================
  momentum_ema: {
    name: 'Momentum + EMA Trend',
    category: 'momentum',
    params: {
      momentumPeriod: { type: 'int', min: 10, max: 21 },
      momentumThresh: { type: 'float', min: 0, max: 5 },
      emaPeriod: { type: 'int', min: 21, max: 50 },
      rsiPeriod: { type: 'int', min: 14, max: 14 },
      atrPeriod: { type: 'int', min: 14, max: 14 },
      stopAtrMult: { type: 'float', min: 1.0, max: 3.0 },
      tpAtrMult: { type: 'float', min: 1.0, max: 5.0 },
      trailingStopPct: { type: 'float', min: 0.005, max: 0.03 },
    },
  },

  roc_trend: {
    name: 'ROC Trend Following',
    category: 'momentum',
    params: {
      rocPeriod: { type: 'int', min: 12, max: 21 },
      rocThresh: { type: 'float', min: 0, max: 5 },
      emaPeriod: { type: 'int', min: 21, max: 50 },
      atrPeriod: { type: 'int', min: 14, max: 14 },
      stopAtrMult: { type: 'float', min: 1.0, max: 3.0 },
      tpAtrMult: { type: 'float', min: 1.0, max: 5.0 },
    },
  },

  // ==================== MARKET PROFILE ====================
  poc_rejection: {
    name: 'Point of Control Rejection',
    category: 'profile',
    params: {
      profilePeriod: { type: 'int', min: 20, max: 50 },
      pocDevPct: { type: 'float', min: 0.005, max: 0.03 },
      rsiPeriod: { type: 'int', min: 14, max: 14 },
      rsiOversold: { type: 'float', min: 25, max: 40 },
      rsiOverbought: { type: 'float', min: 60, max: 75 },
      atrPeriod: { type: 'int', min: 14, max: 14 },
      stopAtrMult: { type: 'float', min: 0.5, max: 2.0 },
      tpAtrMult: { type: 'float', min: 0.5, max: 3.0 },
    },
  },

  // ==================== LIQUIDATION / SENTIMENT ====================
  liquidation_cascade: {
    name: 'Liquidation Cascade',
    category: 'sentiment',
    params: {
      liqWindowBars: { type: 'int', min: 5, max: 20 },
      liqThreshMult: { type: 'float', min: 1.0, max: 5.0 },
      rsiPeriod: { type: 'int', min: 14, max: 14 },
      atrPeriod: { type: 'int', min: 14, max: 14 },
      stopAtrMult: { type: 'float', min: 1.0, max: 3.0 },
      tpAtrMult: { type: 'float', min: 1.0, max: 5.0 },
    },
  },
};

/**
 * Generate a random strategy from a template.
 */
export function randomStrategy(templateKey) {
  const template = STRATEGY_TEMPLATES[templateKey];
  if (!template) throw new Error(`Template not found: ${templateKey}`);
  const params = {};
  for (const [key, spec] of Object.entries(template.params)) {
    if (spec.type === 'int') {
      params[key] = Math.floor(Math.random() * (spec.max - spec.min + 1)) + spec.min;
    } else {
      params[key] = Math.round((Math.random() * (spec.max - spec.min) + spec.min) * 1000) / 1000;
    }
  }
  return { template: templateKey, name: template.name, params };
}

/**
 * Generate N unique random strategies for a template.
 */
export function generateRandomStrategies(templateKey, n) {
  const out = [];
  const seen = new Set();
  let attempts = 0;
  while (out.length < n && attempts < n * 10) {
    attempts++;
    const s = randomStrategy(templateKey);
    const key = JSON.stringify(s.params);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(s);
    }
  }
  return out;
}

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
 * Genetic mutation: perturb a percentage of parameters.
 */
export function mutate(strategy, mutationRate, templateParams) {
  const params = { ...strategy.params };
  for (const [key, spec] of Object.entries(templateParams)) {
    if (Math.random() < mutationRate) {
      if (spec.type === 'int') {
        const delta = Math.floor(Math.random() * 3) - 1;
        params[key] = Math.max(spec.min, Math.min(spec.max, params[key] + delta));
      } else {
        const delta = (Math.random() - 0.5) * 0.2;
        params[key] = Math.max(spec.min, Math.min(spec.max,
          Math.round((params[key] + delta) * 1000) / 1000
        ));
      }
    }
  }
  return { ...strategy, params };
}

/**
 * Genetic crossover: combine parameters from two parents.
 */
export function crossover(parentA, parentB, templateParams) {
  const params = {};
  for (const key of Object.keys(templateParams)) {
    params[key] = Math.random() < 0.5 ? parentA.params[key] : parentB.params[key];
  }
  return { template: parentA.template, name: parentA.name, params };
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
