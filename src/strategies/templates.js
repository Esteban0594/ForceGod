/**
 * Templates de estrategias paramétricas.
 * Cada template define parámetros con rangos que el StrategyGenerator explora.
 */

export const STRATEGY_TEMPLATES = {
  // ============================ TREND FOLLOWING ============================
  ema_cross_rsi: {
    name: 'EMA Cross + RSI Filter',
    params: {
      fastEma: { type: 'int', min: 9, max: 9 },    // only ema9 exists
      slowEma: { type: 'int', min: 21, max: 50 },   // ema21 or ema50
      rsiPeriod: { type: 'int', min: 14, max: 14 },  // only rsi14 exists
      rsiLongThresh: { type: 'float', min: 40, max: 60 },
      rsiShortThresh: { type: 'float', min: 40, max: 60 },
      atrPeriod: { type: 'int', min: 14, max: 14 },  // only atr14 exists
      stopAtrMult: { type: 'float', min: 1.0, max: 3.0 },
      tpAtrMult: { type: 'float', min: 1.0, max: 5.0 },
    },
  },

  macd_bb_trend: {
    name: 'MACD + Bollinger Trend',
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
    params: {
      adxPeriod: { type: 'int', min: 14, max: 14 },
      adxThresh: { type: 'float', min: 20, max: 40 },
      emaPeriod: { type: 'int', min: 21, max: 50 },  // ema21 or ema50
      atrPeriod: { type: 'int', min: 14, max: 14 },
      stopAtrMult: { type: 'float', min: 1.0, max: 3.0 },
      tpAtrMult: { type: 'float', min: 1.0, max: 5.0 },
      trailingStopPct: { type: 'float', min: 0.005, max: 0.03 },
    },
  },

  // ============================ MEAN REVERSION ============================
  bb_reversion: {
    name: 'Bollinger Band Reversion',
    params: {
      bbPeriod: { type: 'int', min: 20, max: 20 },   // bbPeriod20 only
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

  // ============================ VOLATILITY BREAKOUT ============================
  donchian_breakout: {
    name: 'Donchian Breakout',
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
    params: {
      bbPeriod: { type: 'int', min: 20, max: 20 },
      bbStdDev: { type: 'float', min: 2.0, max: 2.0 },
      squeezeThresh: { type: 'float', min: 0.02, max: 0.08 },
      momentumPeriod: { type: 'int', min: 10, max: 21 },  // momentum10 or momentum21
      atrPeriod: { type: 'int', min: 14, max: 14 },
      stopAtrMult: { type: 'float', min: 1.0, max: 3.0 },
      tpAtrMult: { type: 'float', min: 1.0, max: 5.0 },
    },
  },

  // ============================ VOLUME / ORDER FLOW ============================
  obv_trend: {
    name: 'OBV Trend + EMA',
    params: {
      emaPeriod: { type: 'int', min: 21, max: 50 },  // ema21 or ema50
      obvEmaPeriod: { type: 'int', min: 9, max: 9 },  // only ema9
      volumeMult: { type: 'float', min: 1.0, max: 3.0 },
      atrPeriod: { type: 'int', min: 14, max: 14 },
      stopAtrMult: { type: 'float', min: 1.0, max: 3.0 },
      tpAtrMult: { type: 'float', min: 1.0, max: 5.0 },
    },
  },

  funding_divergence: {
    name: 'Funding Rate Divergence',
    params: {
      fundingThresh: { type: 'float', min: -0.001, max: 0.001 },
      rsiPeriod: { type: 'int', min: 14, max: 14 },
      rsiExtreme: { type: 'float', min: 25, max: 40 },
      atrPeriod: { type: 'int', min: 14, max: 14 },
      stopAtrMult: { type: 'float', min: 1.0, max: 3.0 },
      tpAtrMult: { type: 'float', min: 1.0, max: 5.0 },
    },
  },

  // ============================ MOMENTUM ============================
  momentum_ema: {
    name: 'Momentum + EMA Trend',
    params: {
      momentumPeriod: { type: 'int', min: 10, max: 21 },  // momentum10 or momentum21
      momentumThresh: { type: 'float', min: 0, max: 5 },
      emaPeriod: { type: 'int', min: 21, max: 50 },  // ema21 or ema50
      rsiPeriod: { type: 'int', min: 14, max: 14 },
      atrPeriod: { type: 'int', min: 14, max: 14 },
      stopAtrMult: { type: 'float', min: 1.0, max: 3.0 },
      tpAtrMult: { type: 'float', min: 1.0, max: 5.0 },
      trailingStopPct: { type: 'float', min: 0.005, max: 0.03 },
    },
  },

  roc_trend: {
    name: 'ROC Trend Following',
    params: {
      rocPeriod: { type: 'int', min: 12, max: 21 },  // roc12 or roc21
      rocThresh: { type: 'float', min: 0, max: 5 },
      emaPeriod: { type: 'int', min: 21, max: 50 },  // ema21 or ema50
      atrPeriod: { type: 'int', min: 14, max: 14 },
      stopAtrMult: { type: 'float', min: 1.0, max: 3.0 },
      tpAtrMult: { type: 'float', min: 1.0, max: 5.0 },
    },
  },

  // ============================ MARKET PROFILE ============================
  poc_rejection: {
    name: 'Point of Control Rejection',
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

  // ============================ LIQUIDATION / SENTIMENT ============================
  liquidation_cascade: {
    name: 'Liquidation Cascade',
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
 * Devuelve una estrategia con parámetros aleatorios del template.
 */
export function randomStrategy(templateKey) {
  const template = STRATEGY_TEMPLATES[templateKey];
  if (!template) throw new Error(`Template no encontrado: ${templateKey}`);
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
 * Genera N estrategias aleatorias del template dado.
 */
export function generateRandomStrategies(templateKey, n) {
  const out = [];
  const seen = new Set();
  let attempts = 0;
  while (out.length < n && attempts < n * 10) {
    attempts++;
    const s = randomStrategy(templateKey);
    const key = JSON.stringify(s.params);
    if (!seen.has(key)) { seen.add(key); out.push(s); }
  }
  return out;
}

/**
 * Genera un grid de estrategias (submuestreo del espacio).
 */
export function generateGridStrategies(templateKey, maxPerParam = 5) {
  const template = STRATEGY_TEMPLATES[templateKey];
  const params = Object.entries(template.params);
  const strategies = [];

  function recurse(idx, current) {
    if (strategies.length >= 2000) return;
    if (idx === params.length) { strategies.push({ template: templateKey, name: template.name, params: { ...current } }); return; }
    const [key, spec] = params[idx];
    const steps = spec.type === 'int'
      ? Math.min(maxPerParam, spec.max - spec.min + 1)
      : Math.min(maxPerParam, 5);
    for (let i = 0; i < steps; i++) {
      const t = i / (steps - 1);
      if (spec.type === 'int') {
        current[key] = Math.round(spec.min + t * (spec.max - spec.min));
      } else {
        current[key] = Math.round((spec.min + t * (spec.max - spec.min)) * 1000) / 1000;
      }
      recurse(idx + 1, current);
    }
  }

  recurse(0, {});
  return strategies;
}

export function getTemplateKeys() {
  return Object.keys(STRATEGY_TEMPLATES);
}
