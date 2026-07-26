/**
 * Calcula métricas estadísticas profesionales a partir de trades y equity curve.
 */

/**
 * @param {Array} trades - [{side, entry, exit, pnl, equity, entryTs, exitTs, exitReason}]
 * @param {Array} equityCurve - [equity1, equity2, ...]
 * @returns {Object} métricas completas
 */
export function computeMetrics(trades, equityCurve) {
  if (!trades || trades.length === 0) return null;

  const n = trades.length;
  const startEq = equityCurve[0];
  const endEq = equityCurve[equityCurve.length - 1];
  const totalReturn = (endEq - startEq) / startEq;

  // Returns from equity curve (trade-by-trade returns)
  const tradeReturns = [];
  for (let i = 1; i < equityCurve.length; i++) {
    tradeReturns.push((equityCurve[i] - equityCurve[i - 1]) / equityCurve[i - 1]);
  }

  // Daily returns from trades
  const dailyReturns = aggregateDailyReturns(trades);

  // Basic stats
  const wins = trades.filter(t => t.pnl > 0);
  const losses = trades.filter(t => t.pnl <= 0);
  const winRate = wins.length / n;
  const avgWin = wins.length > 0 ? wins.reduce((s, t) => s + t.pnl, 0) / wins.length : 0;
  const avgLoss = losses.length > 0 ? losses.reduce((s, t) => s + t.pnl, 0) / losses.length : 0;
  const expectancy = winRate * avgWin + (1 - winRate) * avgLoss;
  const profitFactor = avgLoss !== 0 ? Math.abs(avgWin / avgLoss) : (avgWin > 0 ? Infinity : 0);

  // Drawdown
  const { maxDrawdown, maxDrawdownPct, recoveryFactor, ulcerIndex } = computeDrawdown(equityCurve);

  // Sharpe / Sortino / Calmar
  // Use trade returns for volatility if daily returns are insufficient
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

  // Annualize based on avg holding period
  const avgHoldingBars = n > 0
    ? trades.reduce((s, t) => s + (t.exitTs - t.entryTs), 0) / n / 3600
    : 1;
  const barsPerYear = 8760; // 365*24
  const tradesPerYear = barsPerYear / Math.max(avgHoldingBars, 1);
  const periodsPerYear = tradesPerYear;

  const annualizedReturn = meanReturn * periodsPerYear;
  const annualizedVol = stdReturn * Math.sqrt(periodsPerYear);
  const sharpeRatio = stdReturn !== 0 ? (meanReturn / stdReturn) * Math.sqrt(periodsPerYear) : 0;
  const sortinoRatio = downsideStd !== 0 ? (meanReturn / downsideStd) * Math.sqrt(periodsPerYear) : 0;
  const calmarRatio = maxDrawdownPct !== 0 ? totalReturn / maxDrawdownPct : 0;

  // Consistency
  const winningTrades = trades.filter(t => t.pnl > 0).length;
  const consistency = n > 0 ? winningTrades / n : 0;

  // Consecutive losses
  let maxConsecLosses = 0, currentConsec = 0;
  for (const t of trades) {
    if (t.pnl <= 0) { currentConsec++; maxConsecLosses = Math.max(maxConsecLosses, currentConsec); }
    else currentConsec = 0;
  }

  return {
    totalTrades: n,
    wins: wins.length,
    losses: losses.length,
    winRate: Math.round(winRate * 10000) / 10000,
    profitFactor: Math.round(profitFactor * 1000) / 1000,
    expectancy: Math.round(expectancy * 10000) / 10000,
    avgWin: Math.round(avgWin * 10000) / 10000,
    avgLoss: Math.round(avgLoss * 10000) / 10000,
    totalReturn: Math.round(totalReturn * 10000) / 10000,
    annualizedReturn: Math.round(annualizedReturn * 10000) / 10000,
    annualizedVolatility: Math.round(annualizedVol * 10000) / 10000,
    sharpeRatio: Math.round(sharpeRatio * 1000) / 1000,
    sortinoRatio: Math.round(sortinoRatio * 1000) / 1000,
    calmarRatio: Math.round(calmarRatio * 1000) / 1000,
    maxDrawdown: Math.round(maxDrawdown * 10000) / 10000,
    maxDrawdownPct: Math.round(maxDrawdownPct * 10000) / 10000,
    recoveryFactor: Math.round(recoveryFactor * 1000) / 1000,
    ulcerIndex: Math.round(ulcerIndex * 1000) / 1000,
    consistency: Math.round(consistency * 10000) / 10000,
    maxConsecLosses,
    startingEquity: startEq,
    endingEquity: endEq,
  };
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
  const recoveryFactor = maxDD !== 0 ? totalReturn / maxDD : (totalReturn > 0 ? Infinity : 0);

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
  for (const [_, pnl] of sorted) {
    const newEq = prevEq + pnl;
    returns.push((newEq - prevEq) / prevEq);
    prevEq = newEq;
  }
  return returns.length > 0 ? returns : [0];
}

/**
 * Score compuesto para rankear estrategias.
 */
export function computeScore(metrics) {
  if (!metrics) return -Infinity;
  let score = 0;

  // Core profitability (most important)
  score += metrics.profitFactor * 20;
  score += metrics.expectancy * 10;

  // Risk-adjusted returns
  score += Math.min(metrics.sharpeRatio, 5) * 8;  // cap Sharpe at 5 to prevent gaming
  score += Math.min(metrics.sortinoRatio, 5) * 4;

  // Drawdown penalty (critical)
  score -= metrics.maxDrawdownPct * 100;
  score -= metrics.ulcerIndex * 2;

  // Consistency
  score += metrics.winRate * 10;
  score += metrics.consistency * 5;

  // Trade count (reward reasonable frequency)
  if (metrics.totalTrades >= 30) score += 10;
  else if (metrics.totalTrades >= 15) score += 5;
  else score -= 30;

  // Recovery factor
  if (metrics.recoveryFactor > 1) score += metrics.recoveryFactor * 3;

  // Penalties for bad strategies
  if (metrics.profitFactor < 1.0) score -= 50;
  if (metrics.maxDrawdownPct > 0.10) score -= 30;
  if (metrics.maxConsecLosses > 10) score -= 20;

  return Math.round(score * 1000) / 1000;
}
