/**
 * Domain: Technical indicators — pure math, zero dependencies.
 * Each function takes arrays of numbers and returns arrays of the same length.
 */

export function ema(values, period) {
  if (values.length < period) return new Array(values.length).fill(NaN);
  const result = new Array(values.length).fill(NaN);
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let prev = sum / period;
  result[period - 1] = prev;
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    result[i] = prev;
  }
  return result;
}

export function sma(values, period) {
  if (values.length < period) return new Array(values.length).fill(NaN);
  const result = new Array(values.length).fill(NaN);
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  result[period - 1] = sum / period;
  for (let i = period; i < values.length; i++) {
    sum = sum - values[i - period] + values[i];
    result[i] = sum / period;
  }
  return result;
}

export function rsi(closes, period = 14) {
  if (closes.length < period + 1) return new Array(closes.length).fill(NaN);
  const result = new Array(closes.length).fill(NaN);
  let avgGain = 0, avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) avgGain += diff; else avgLoss += Math.abs(diff);
  }
  avgGain /= period;
  avgLoss /= period;
  result[period] = 100 - (100 / (1 + avgGain / (avgLoss || 1e-10)));
  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + (diff > 0 ? diff : 0)) / period;
    avgLoss = (avgLoss * (period - 1) + (diff < 0 ? Math.abs(diff) : 0)) / period;
    result[i] = 100 - (100 / (1 + avgGain / (avgLoss || 1e-10)));
  }
  return result;
}

export function atr(highs, lows, closes, period = 14) {
  if (closes.length < period + 1) return new Array(closes.length).fill(NaN);
  const result = new Array(closes.length).fill(NaN);
  const trs = new Array(closes.length).fill(NaN);
  trs[0] = highs[0] - lows[0];
  for (let i = 1; i < closes.length; i++) {
    trs[i] = Math.max(
      highs[i] - lows[i],
      Math.abs(highs[i] - closes[i - 1]),
      Math.abs(lows[i] - closes[i - 1])
    );
  }
  let sum = 0;
  for (let i = 1; i <= period; i++) sum += trs[i];
  let prev = sum / period;
  result[period] = prev;
  for (let i = period + 1; i < closes.length; i++) {
    prev = (prev * (period - 1) + trs[i]) / period;
    result[i] = prev;
  }
  return result;
}

export function adx(highs, lows, closes, period = 14) {
  const len = closes.length;
  if (len < period * 2 + 1) return new Array(len).fill(NaN);
  const result = new Array(len).fill(NaN);
  const tr = new Array(len).fill(NaN);
  const plusDM = new Array(len).fill(NaN);
  const minusDM = new Array(len).fill(NaN);

  for (let i = 1; i < len; i++) {
    const upMove = highs[i] - highs[i - 1];
    const downMove = lows[i - 1] - lows[i];
    plusDM[i] = upMove > downMove && upMove > 0 ? upMove : 0;
    minusDM[i] = downMove > upMove && downMove > 0 ? downMove : 0;
    tr[i] = Math.max(highs[i] - lows[i], Math.abs(highs[i] - closes[i - 1]), Math.abs(lows[i] - closes[i - 1]));
  }

  let trSum = 0, plusDMSum = 0, minusDMSum = 0;
  for (let i = 1; i <= period; i++) {
    trSum += tr[i]; plusDMSum += plusDM[i]; minusDMSum += minusDM[i];
  }
  let trSmooth = trSum, plusDMSmooth = plusDMSum, minusDMSmooth = minusDMSum;

  const plusDI = new Array(len).fill(NaN);
  const minusDI = new Array(len).fill(NaN);
  plusDI[period] = (plusDMSmooth / trSmooth) * 100;
  minusDI[period] = (minusDMSmooth / trSmooth) * 100;

  for (let i = period + 1; i < len; i++) {
    trSmooth = trSmooth - (trSmooth / period) + tr[i];
    plusDMSmooth = plusDMSmooth - (plusDMSmooth / period) + plusDM[i];
    minusDMSmooth = minusDMSmooth - (minusDMSmooth / period) + minusDM[i];
    plusDI[i] = (plusDMSmooth / trSmooth) * 100;
    minusDI[i] = (minusDMSmooth / trSmooth) * 100;
  }

  const dx = new Array(len).fill(NaN);
  for (let i = period; i < len; i++) {
    const diSum = plusDI[i] + minusDI[i];
    dx[i] = diSum === 0 ? 0 : (Math.abs(plusDI[i] - minusDI[i]) / diSum) * 100;
  }

  let adxPrev = 0;
  let count = 0;
  for (let i = period; i < len; i++) {
    if (!isNaN(dx[i])) { adxPrev += dx[i]; count++; }
  }
  if (count > 0) adxPrev /= count;
  result[period * 2 - 1] = adxPrev;
  for (let i = period * 2; i < len; i++) {
    adxPrev = (adxPrev * (period - 1) + dx[i]) / period;
    result[i] = adxPrev;
  }
  return result;
}

export function macd(closes, fastPeriod = 12, slowPeriod = 26, signalPeriod = 9) {
  const fastEma = ema(closes, fastPeriod);
  const slowEma = ema(closes, slowPeriod);
  const macdLine = closes.map((_, i) => {
    if (isNaN(fastEma[i]) || isNaN(slowEma[i])) return NaN;
    return fastEma[i] - slowEma[i];
  });
  const signalLine = ema(macdLine.map(v => isNaN(v) ? 0 : v), signalPeriod);
  const histogram = macdLine.map((v, i) => {
    if (isNaN(v) || isNaN(signalLine[i])) return NaN;
    return v - signalLine[i];
  });
  return { macd: macdLine, signal: signalLine, histogram };
}

export function bollingerBands(closes, period = 20, stdDev = 2) {
  const mid = sma(closes, period);
  const std = rollingStd(closes, period);
  const upper = mid.map((m, i) => isNaN(m) || isNaN(std[i]) ? NaN : m + stdDev * std[i]);
  const lower = mid.map((m, i) => isNaN(m) || isNaN(std[i]) ? NaN : m - stdDev * std[i]);
  return { mid, upper, lower };
}

export function vwap(highs, lows, closes, volumes) {
  const result = new Array(closes.length).fill(NaN);
  let cumPV = 0, cumVol = 0;
  for (let i = 0; i < closes.length; i++) {
    const typical = (highs[i] + lows[i] + closes[i]) / 3;
    cumPV += typical * volumes[i];
    cumVol += volumes[i];
    result[i] = cumVol === 0 ? NaN : cumPV / cumVol;
  }
  return result;
}

export function momentum(closes, period = 10) {
  const result = new Array(closes.length).fill(NaN);
  for (let i = period; i < closes.length; i++) {
    result[i] = closes[i] - closes[i - period];
  }
  return result;
}

export function stochastic(highs, lows, closes, kPeriod = 14, dPeriod = 3) {
  const kValues = new Array(closes.length).fill(NaN);
  for (let i = kPeriod - 1; i < closes.length; i++) {
    let highest = -Infinity, lowest = Infinity;
    for (let j = i - kPeriod + 1; j <= i; j++) {
      if (highs[j] > highest) highest = highs[j];
      if (lows[j] < lowest) lowest = lows[j];
    }
    const range = highest - lowest;
    kValues[i] = range === 0 ? 50 : ((closes[i] - lowest) / range) * 100;
  }
  const dValues = sma(kValues.map(v => isNaN(v) ? 50 : v), dPeriod);
  return { k: kValues, d: dValues };
}

export function cci(highs, lows, closes, period = 20) {
  const result = new Array(closes.length).fill(NaN);
  for (let i = period - 1; i < closes.length; i++) {
    const tp = [];
    for (let j = i - period + 1; j <= i; j++) {
      tp.push((highs[j] + lows[j] + closes[j]) / 3);
    }
    const mean = tp.reduce((a, b) => a + b, 0) / period;
    const meanDev = tp.reduce((sum, v) => sum + Math.abs(v - mean), 0) / period;
    result[i] = meanDev === 0 ? 0 : (tp[tp.length - 1] - mean) / (0.015 * meanDev);
  }
  return result;
}

export function rollingStd(values, period) {
  const result = new Array(values.length).fill(NaN);
  for (let i = period - 1; i < values.length; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += values[j];
    const mean = sum / period;
    let variance = 0;
    for (let j = i - period + 1; j <= i; j++) variance += (values[j] - mean) ** 2;
    result[i] = Math.sqrt(variance / period);
  }
  return result;
}

export function rollingMax(values, period) {
  const result = new Array(values.length).fill(NaN);
  for (let i = period - 1; i < values.length; i++) {
    let max = -Infinity;
    for (let j = i - period + 1; j <= i; j++) if (values[j] > max) max = values[j];
    result[i] = max;
  }
  return result;
}

export function rollingMin(values, period) {
  const result = new Array(values.length).fill(NaN);
  for (let i = period - 1; i < values.length; i++) {
    let min = Infinity;
    for (let j = i - period + 1; j <= i; j++) if (values[j] < min) min = values[j];
    result[i] = min;
  }
  return result;
}

export function roc(closes, period = 12) {
  const result = new Array(closes.length).fill(NaN);
  for (let i = period; i < closes.length; i++) {
    if (closes[i - period] !== 0) {
      result[i] = ((closes[i] - closes[i - period]) / closes[i - period]) * 100;
    }
  }
  return result;
}

export function williamsR(highs, lows, closes, period = 14) {
  const result = new Array(closes.length).fill(NaN);
  for (let i = period - 1; i < closes.length; i++) {
    let highest = -Infinity, lowest = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      if (highs[j] > highest) highest = highs[j];
      if (lows[j] < lowest) lowest = lows[j];
    }
    const range = highest - lowest;
    result[i] = range === 0 ? -50 : ((highest - closes[i]) / range) * -100;
  }
  return result;
}

export function obv(closes, volumes) {
  const result = new Array(closes.length).fill(0);
  for (let i = 1; i < closes.length; i++) {
    if (closes[i] > closes[i - 1]) result[i] = result[i - 1] + volumes[i];
    else if (closes[i] < closes[i - 1]) result[i] = result[i - 1] - volumes[i];
    else result[i] = result[i - 1];
  }
  return result;
}

export function emaSlope(values, period = 10) {
  const result = new Array(values.length).fill(NaN);
  for (let i = period; i < values.length; i++) {
    if (!isNaN(values[i]) && !isNaN(values[i - period])) {
      result[i] = values[i] - values[i - period];
    }
  }
  return result;
}

export function trueRange(highs, lows, closes) {
  const result = new Array(closes.length).fill(NaN);
  result[0] = highs[0] - lows[0];
  for (let i = 1; i < closes.length; i++) {
    result[i] = Math.max(
      highs[i] - lows[i],
      Math.abs(highs[i] - closes[i - 1]),
      Math.abs(lows[i] - closes[i - 1])
    );
  }
  return result;
}

export function isNaN(v) { return v !== v; }
