/**
 * Domain: Metrics computation and scoring.
 * Zero dependencies — pure domain logic.
 */

/**
 * Compute all performance metrics from trades and equity curve.
 * @param {Trade[]} trades
 * @param {number[]} equityCurve
 * @returns {Metrics|null}
 */
export function computeMetrics(trades, equityCurve) {
  if (!trades || trades.length === 0 || !equityCurve || equityCurve.length === 0) return null;

  const n = trades.length;
  const startEq = equityCurve[0];
  const endEq = equityCurve[equityCurve.length - 1];
  const totalReturn = (endEq - startEq) / startEq;

  const tradeReturns = [];
  for (let i = 1; i < equityCurve.length; i++) {
    tradeReturns.push((equityCurve[i] - equityCurve[i - 1]) / equityCurve[i - 1]);
  }

  const dailyReturns = aggregateDailyReturns(trades);

  const wins = trades.filter(t => t.pnl > 0);
  const losses = trades.filter(t => t.pnl <= 0);
  const winRate = wins.length / n;
  const avgWin = wins.length > 0 ? wins.reduce((s, t) => s + t.pnl, 0) / wins.length : 0;
  const avgLoss = losses.length > 0 ? losses.reduce((s, t) => s + t.pnl, 0) / losses.length : 0;
  const expectancy = winRate * avgWin + (1 - winRate) * avgLoss;
  const profitFactor = avgLoss !== 0 ? Math.abs(avgWin / avgLoss) : (avgWin > 0 ? Infinity : 0);

  const { maxDrawdown, maxDrawdownPct, recoveryFactor, ulcerIndex } = computeDrawdown(equityCurve);

  const returnsForStats = dailyReturns.length >= 3 ? dailyReturns : tradeReturns;
  const meanReturn = returnsForStats.length > 0
    ? returnsForStats.reduce((a, b) => a + b, 0) / returnsForStats.length
    : 0;
  const stdReturn = returnsForStats.length > 1
    ? Math.sqrt(returnsForStats.reduce((s, r) => s + (r - meanReturn) ** 2, 0) / returnsForStats.length)
    : 0;
  const downsideReturns = returnsForStats.filter(r => r < 0);
  const downsideStd = downsideReturns.length > 1
    ? Math.sqrt(downsideReturns.reduce((s, r) => s + r ** 2, 0) / downsideReturns.length)
    : 0;

  const avgHoldingBars = n > 0
    ? trades.reduce((s, t) => s + (t.exitTs - t.entryTs), 0) / n / 3600
    : 1;
  const barsPerYear = 8760;
  const periodsPerYear = barsPerYear / Math.max(avgHoldingBars, 1);

  const sharpeRatio = stdReturn !== 0 ? (meanReturn / stdReturn) * Math.sqrt(periodsPerYear) : 0;
  const sortinoRatio = downsideStd !== 0 ? (meanReturn / downsideStd) * Math.sqrt(periodsPerYear) : 0;
  const calmarRatio = maxDrawdownPct !== 0 ? totalReturn / maxDrawdownPct : 0;

  const consistency = n > 0 ? wins.length / n : 0;

  let maxConsecLosses = 0;
  let currentConsec = 0;
  for (const t of trades) {
    if (t.pnl <= 0) { currentConsec++; maxConsecLosses = Math.max(maxConsecLosses, currentConsec); }
    else currentConsec = 0;
  }

  return {
    totalTrades: n,
    wins: wins.length,
    losses: losses.length,
    winRate: round4(winRate),
    profitFactor: round3(profitFactor),
    expectancy: round4(expectancy),
    avgWin: round4(avgWin),
    avgLoss: round4(avgLoss),
    totalReturn: round4(totalReturn),
    annualizedReturn: round4(meanReturn * periodsPerYear),
    annualizedVolatility: round4(stdReturn * Math.sqrt(periodsPerYear)),
    sharpeRatio: round3(sharpeRatio),
    sortinoRatio: round3(sortinoRatio),
    calmarRatio: round3(calmarRatio),
    maxDrawdown: round4(maxDrawdown),
    maxDrawdownPct: round4(maxDrawdownPct),
    recoveryFactor: round3(recoveryFactor),
    ulcerIndex: round3(ulcerIndex),
    consistency: round4(consistency),
    maxConsecLosses,
    startingEquity: startEq,
    endingEquity: endEq,
  };
}

/**
 * Composite score for strategy ranking.
 */
export function computeScore(metrics) {
  if (!metrics) return -Infinity;
  let score = 0;

  score += metrics.profitFactor * 20;
  score += metrics.expectancy * 10;
  score += Math.min(metrics.sharpeRatio, 5) * 8;
  score += Math.min(metrics.sortinoRatio, 5) * 4;
  score -= metrics.maxDrawdownPct * 100;
  score -= metrics.ulcerIndex * 2;
  score += metrics.winRate * 10;
  score += metrics.consistency * 5;

  if (metrics.totalTrades >= 30) score += 10;
  else if (metrics.totalTrades >= 15) score += 5;
  else score -= 30;

  if (metrics.recoveryFactor > 1) score += metrics.recoveryFactor * 3;

  if (metrics.profitFactor < 1.0) score -= 50;
  if (metrics.maxDrawdownPct > 0.10) score -= 30;
  if (metrics.maxConsecLosses > 10) score -= 20;

  return Math.round(score * 1000) / 1000;
}

function computeDrawdown(equityCurve) {
  let peak = equityCurve[0];
  let maxDD = 0;
  let maxDDPct = 0;
  let sumSqDD = 0;

  for (const eq of equityCurve) {
    if (eq > peak) peak = eq;
    const dd = peak - eq;
    const ddPct = peak !== 0 ? dd / peak : 0;
    if (dd > maxDD) maxDD = dd;
    if (ddPct > maxDDPct) maxDDPct = ddPct;
    sumSqDD += ddPct * ddPct;
  }

  const ulcerIndex = equityCurve.length > 0 ? Math.sqrt(sumSqDD / equityCurve.length) * 100 : 0;
  const totalReturn = (equityCurve[equityCurve.length - 1] - equityCurve[0]) / equityCurve[0];
  const recoveryFactor = maxDD !== 0 ? totalReturn / (maxDD / equityCurve[0]) : (totalReturn > 0 ? Infinity : 0);

  return { maxDrawdown: maxDD, maxDrawdownPct: maxDDPct, recoveryFactor, ulcerIndex };
}

function aggregateDailyReturns(trades) {
  if (trades.length === 0) return [0];
  const dayMap = new Map();
  for (const t of trades) {
    const day = Math.floor(t.exitTs / 86400);
    if (!dayMap.has(day)) dayMap.set(day, 0);
    dayMap.set(day, dayMap.get(day) + t.pnl);
  }
  const sorted = [...dayMap.entries()].sort((a, b) => a[0] - b[0]);
  const startEq = 10000;
  const returns = [];
  let prevEq = startEq;
  for (const [, pnl] of sorted) {
    const newEq = prevEq + pnl;
    returns.push((newEq - prevEq) / prevEq);
    prevEq = newEq;
  }
  return returns.length > 0 ? returns : [0];
}

function round3(v) { return Math.round(v * 1000) / 1000; }
function round4(v) { return Math.round(v * 10000) / 10000; }
