let es, lineNum = 0;
const termBody = document.getElementById('termBody');
const PHASES = ['collect','features','research','validate','trade'];

function connectSSE() {
  try {
    es = new EventSource('/api/stream');
    es.onmessage = e => {
      try {
        const d = JSON.parse(e.data);
        if (d.type === 'terminal') addTermLine(d.entry);
        else if (d.type === 'trading') handleTrading(d);
        else if (d.type === 'log') addTermLine(d.entry);
      } catch {}
    };
    es.onerror = () => { setTimeout(connectSSE, 3000); };
    es.onopen = () => { document.getElementById('dbBadge').textContent = 'DB: OK'; };
  } catch { setTimeout(connectSSE, 3000); }
}

function handleTrading(d) {
  if (d.status === 'pipeline_started') {
    document.getElementById('btnStart').style.display = 'none';
    document.getElementById('btnStop').style.display = '';
    resetPipelineUI();
  } else if (d.status === 'pipeline_complete' || d.status === 'pipeline_error' || d.status === 'stopping') {
    document.getElementById('btnStart').style.display = '';
    document.getElementById('btnStop').style.display = 'none';
    if (d.stats) updateStats(d.stats);
  } else if (d.balance !== undefined) {
    document.getElementById('bal').textContent = '$' + Number(d.balance).toFixed(2);
  } else if (d.trade) {
    document.getElementById('posSym').textContent = d.trade.symbol;
    document.getElementById('posSide').textContent = d.trade.side;
    document.getElementById('posSide').className = 'v ' + (d.trade.side === 'Buy' ? 'gr' : 'rd');
    document.getElementById('posEntry').textContent = '$' + d.trade.entryPrice;
  } else if (d.position_closed) {
    document.getElementById('posSym').textContent = '--';
    document.getElementById('posSide').textContent = '--';
    document.getElementById('posEntry').textContent = '--';
  } else if (d.stats) {
    updateStats(d.stats);
  }
}

function updateStats(s) {
  document.getElementById('trades').textContent = s.totalTrades || 0;
  document.getElementById('wl').textContent = `${s.wins||0}/${s.losses||0}`;
  document.getElementById('pnl').textContent = '$' + (s.totalPnl||0).toFixed(2);
  document.getElementById('pnl').className = 'v ' + ((s.totalPnl||0) >= 0 ? 'gr' : 'rd');
}

function resetPipelineUI() {
  PHASES.forEach(p => {
    const el = document.getElementById('step-' + p);
    el.className = 'pipe-step';
    el.querySelector('.icon').textContent = '○';
    el.querySelector('.pct').textContent = '';
  });
  document.getElementById('progressFill').style.width = '0%';
  document.getElementById('progressText').textContent = '0%';
  termBody.innerHTML = '';
  lineNum = 0;
  document.getElementById('lineCount').textContent = '0 lines';
}

function addTermLine(entry) {
  if (!entry) return;
  const line = document.createElement('div');
  line.className = 'line';
  const ts = entry.ts ? entry.ts.slice(11,19) : '';
  const lvl = (entry.level || 'info').toUpperCase();
  let cls = entry.level || 'info';
  if (entry.msg && entry.msg.includes('✓')) cls = 'highlight';
  line.innerHTML = `<span class="ts">${ts}</span> <span class="${cls}">[${lvl}]</span> ${escHtml(entry.msg || '')}`;
  termBody.appendChild(line);
  termBody.scrollTop = termBody.scrollHeight;
  lineNum++;
  document.getElementById('lineCount').textContent = lineNum + ' lines';

  if (entry.msg) {
    const msg = entry.msg;
    if (msg.includes('PHASE 1/5')) setPhase('collect','active');
    else if (msg.includes('PHASE 2/5')) { setPhase('collect','done'); setPhase('features','active'); }
    else if (msg.includes('PHASE 3/5')) { setPhase('features','done'); setPhase('research','active'); }
    else if (msg.includes('PHASE 4/5')) { setPhase('research','done'); setPhase('validate','active'); }
    else if (msg.includes('PHASE 5/5')) { setPhase('validate','done'); setPhase('trade','active'); }
    else if (msg.includes('PIPELINE COMPLETE')) { setPhase('trade','done'); setPhase('collect','done'); }

    const pctMatch = msg.match(/\[(\d+)%\]/);
    if (pctMatch) {
      const pct = pctMatch[1];
      document.getElementById('progressFill').style.width = pct + '%';
      document.getElementById('progressText').textContent = pct + '%';
      const active = document.querySelector('.pipe-step.active');
      if (active) active.querySelector('.pct').textContent = pct + '%';
    }
  }
}

function setPhase(phase, state) {
  const el = document.getElementById('step-' + phase);
  if (!el) return;
  el.className = 'pipe-step ' + state;
  if (state === 'done') el.querySelector('.icon').textContent = '✓';
  else if (state === 'active') el.querySelector('.icon').textContent = '▶';
}

function escHtml(s) { return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }

async function startPipeline() {
  document.getElementById('btnStart').disabled = true;
  document.getElementById('btnStart').textContent = 'STARTING...';
  const r = await api('/api/trading/start', 'POST', {});
  if (r.error) {
    alert(r.error);
    document.getElementById('btnStart').disabled = false;
    document.getElementById('btnStart').textContent = '▶ START BRUTEFORCE';
  }
}

async function stopPipeline() {
  document.getElementById('btnStop').disabled = true;
  document.getElementById('btnStop').textContent = 'STOPPING...';
  await api('/api/trading/stop', 'POST', {});
}

async function api(url, method = 'GET', body) {
  const opts = { method };
  if (body) {
    opts.headers = { 'Content-Type': 'application/json' };
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(url, opts);
  const text = await res.text();
  try { return JSON.parse(text); } catch { return { error: text || 'Invalid response' }; }
}

function openSettings() { document.getElementById('settingsModal').classList.add('active'); }
function closeSettings() { document.getElementById('settingsModal').classList.remove('active'); }

async function testAndSave() {
  const key = document.getElementById('cfgApiKey').value.trim();
  const secret = document.getElementById('cfgApiSecret').value.trim();
  const testnet = document.getElementById('cfgTestnet').checked;
  if (!key || !secret) { alert('Enter API key and secret'); return; }

  const r = await api('/api/config/apikey', 'POST', { apiKey: key, apiSecret: secret, testnet });
  if (r.error) { alert('Save failed: ' + r.error); return; }

  const t = await api('/api/config/test-connection', 'POST', {});
  if (t.connected && t.auth) {
    document.getElementById('apiBadge').textContent = testnet ? 'TESTNET' : 'MAINNET';
    document.getElementById('apiBadge').className = 'badge ok';
    closeSettings();
    alert('Connected! Wallets: ' + (t.wallets || 0));
  } else if (t.connected) {
    alert('Connected but auth failed. Check your API key permissions.');
  } else {
    alert('Connection failed: ' + (t.msg || 'unknown error'));
  }
}

async function refresh() {
  try {
    const [s, h] = await Promise.allSettled([api('/api/system/status'), api('/api/health')]);
    if (s.status === 'fulfilled') {
      const d = s.value;
      document.getElementById('cpu').textContent = (d.cpu[0]||0).toFixed(2);
      document.getElementById('mem').textContent = (d.memory.used/1073741824).toFixed(1) + ' GB';
      document.getElementById('upt').textContent = Math.floor(d.uptime/3600) + 'h';
      document.getElementById('nodeVer').textContent = d.nodeVersion;
    }
    if (h.status === 'fulfilled') {
      document.getElementById('dbBadge').textContent = 'DB: ' + h.value.status.toUpperCase();
    }
    const ts = await api('/api/trading/status');
    if (ts && ts.running !== undefined) {
      if (ts.running) {
        document.getElementById('btnStart').style.display = 'none';
        document.getElementById('btnStop').style.display = '';
      }
      if (ts.stats) updateStats(ts.stats);
      if (ts.pipeline) {
        const pi = ts.pipeline;
        PHASES.forEach(p => {
          const el = document.getElementById('step-' + p);
          const idx = PHASES.indexOf(p);
          const curIdx = PHASES.indexOf(pi.phase);
          if (idx < curIdx) { el.className = 'pipe-step done'; el.querySelector('.icon').textContent = '✓'; }
          else if (idx === curIdx && pi.phase !== 'done') { el.className = 'pipe-step active'; el.querySelector('.icon').textContent = '▶'; el.querySelector('.pct').textContent = pi.progress + '%'; }
        });
        if (pi.phase === 'done') {
          document.getElementById('progressFill').style.width = '100%';
          document.getElementById('progressText').textContent = '100%';
        }
      }
    }
  } catch {}
}

async function loadConfig() {
  try {
    const cfg = await api('/api/config');
    if (cfg.hasApiKey) {
      document.getElementById('apiBadge').textContent = cfg.testnet ? 'TESTNET' : 'MAINNET';
      document.getElementById('apiBadge').className = 'badge ok';
    }
    document.getElementById('cfgTestnet').checked = !!cfg.testnet;
    if (cfg.symbols) document.getElementById('cfgSymbols').value = cfg.symbols.join(',');
    if (cfg.timeframes) document.getElementById('cfgTimeframes').value = cfg.timeframes.join(',');
    if (cfg.lookbackMonths) document.getElementById('cfgLookback').value = cfg.lookbackMonths;
  } catch {}
}

connectSSE();
loadConfig();
refresh();
setInterval(refresh, 5000);
