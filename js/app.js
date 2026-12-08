/* =====================================================================
 *  SCIMITAR Production Assistant – main UI logic
 *  Wells data is read online: data/meta.json + data/wells/<WELL>.json
 *  (built automatically from Google Drive by the GitHub Action)
 * ===================================================================== */
(function () {
  'use strict';
  const C = window.APP_CONFIG;
  const $ = id => document.getElementById(id);
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  let META = null, WELLMAP = {}, charts = [], loadingMeta = false;

  /* ---------- helpers ---------- */
  const isNum = v => typeof v === 'number' && isFinite(v);
  function fmt(v, d = 0) {
    if (!isNum(v)) return (v === null || v === undefined || v === '') ? '—' : String(v).trim();
    return v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  }
  const pct = (v, d = 1) => isNum(v) ? fmt(v * 100, d) + ' %' : '—';
  function isoToNice(iso) { if (!iso) return '—'; const [y, m, d] = iso.split('-'); return d + '-' + MONTHS[+m - 1] + '-' + y; }
  const serialToMs = s => Math.round((s - 25569) * 86400000);
  const msToLabel = ms => { const d = new Date(ms); return MONTHS[d.getUTCMonth()] + '-' + String(d.getUTCFullYear()).slice(2); };
  const msToDay = ms => { const d = new Date(ms); return d.getUTCDate() + '-' + MONTHS[d.getUTCMonth()] + '-' + d.getUTCFullYear(); };
  const show = (el, on) => el.classList.toggle('hidden', !on);
  const normKey = s => String(s || '').trim().toUpperCase().replace(/\s+/g, '');

  async function getJSON(url) {
    const r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) throw new Error(r.status === 404 ? 'NOT_FOUND' : 'HTTP ' + r.status);
    return r.json();
  }

  /* ---------- routing ---------- */
  function route() {
    const h = location.hash;
    const v = h.startsWith('#/test') ? 'test' : h.startsWith('#/wells') ? 'wells' : h.startsWith('#/top') ? 'top' : 'home';
    ['home', 'test', 'wells', 'top'].forEach(n => show($('view-' + n), n === v));
    window.scrollTo(0, 0);
    if (v === 'wells') {
      const w = decodeURIComponent(h.split('/')[2] || '');
      loadMeta().then(() => { if (w) { $('in-well').value = w; showWell(); } });
    }
    if (v === 'top') loadTop();
  }
  window.addEventListener('hashchange', route);

  /* =====================================================================
   *  1) WELL TEST
   * ===================================================================== */
  let tankSel = null;
  function buildTanks() {
    const box = $('tank-list'); box.innerHTML = '';
    C.tanks.forEach((t, i) => {
      const el = document.createElement('div');
      el.className = 'tank';
      const sub = 'm × ' + (t.dims.length ? t.dims.join(' × ') + ' × ' : '') + C.bblPerM3 + ' × 24 ÷ hrs';
      el.innerHTML = '<span class="num">' + (i + 1) + '</span><span class="tl"><b>' + t.label + '</b><small>' + sub + '</small></span><span class="dot"></span>';
      el.onclick = () => { tankSel = t; box.querySelectorAll('.tank').forEach(x => x.classList.toggle('on', x === el)); show($('test-err'), false); };
      box.appendChild(el);
    });
  }
  function calcTest() {
    const cm = parseFloat($('in-cm').value), hrs = parseFloat($('in-hrs').value), err = $('test-err');
    let msg = '';
    if (!tankSel) msg = 'Please select a tank type first.';
    else if (!(cm > 0)) msg = 'Please enter the level in cm (greater than 0).';
    else if (!(hrs > 0)) msg = 'Please enter the test duration in hours (greater than 0).';
    if (msg) { err.textContent = msg; show(err, true); show($('test-result'), false); return; }
    show(err, false);
    const m = cm / 100;                                       // cm → m
    const factor = tankSel.dims.reduce((a, b) => a * b, 1);
    const rate = m * factor * C.bblPerM3 * 24 / hrs;
    $('res-num').textContent = fmt(rate, 1);
    const parts = [fmt(m, 3) + ' m'].concat(tankSel.dims.map(String)).concat([String(C.bblPerM3), '24']);
    $('res-formula').innerHTML = '<b>' + tankSel.label + '</b><br>' + cm + ' cm = ' + fmt(m, 3) + ' m<br>(' +
      parts.join(' × ') + ') ÷ ' + hrs + ' hrs = <b>' + fmt(rate, 2) + ' BFPD</b>';
    show($('test-result'), true);
    $('test-result').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  /* =====================================================================
   *  2) WELLS PRODUCTION DATA (online)
   * ===================================================================== */
  const setMsg = t => { $('sync-msg').textContent = t; };

  async function loadMeta() {
    if (loadingMeta) return;
    loadingMeta = true; $('btn-sync').disabled = true;
    setMsg('Connecting…');
    try {
      META = await getJSON('data/meta.json');
      WELLMAP = {};
      META.wells.forEach(([name, file]) => { WELLMAP[normKey(name)] = { name, file }; });
      $('last-update').textContent = isoToNice(META.lastUpdate);
      $('well-list').innerHTML = META.wells.map(w => '<option value="' + w[0] + '">').join('');
      $('btn-show').disabled = false;
      setMsg(META.wells.length + ' wells' + (navigator.onLine ? '' : ' · offline (saved copy)'));
    } catch (e) {
      console.error(e);
      setMsg(e.message === 'NOT_FOUND'
        ? 'Wells data has not been published yet (run the "Update data & deploy" action on GitHub).'
        : 'No internet connection – connect and press ⟳.');
    } finally { loadingMeta = false; $('btn-sync').disabled = false; }
  }

  /* ---------- well view ---------- */
  function pumpCapacity(pumpSize, sl, spm) {
    // Excel: 0.1166 × (pump size)² × SPM × SL
    const s = String(pumpSize || ''); let d = null;
    for (let n = 1; n <= 10 && n <= s.length; n++) {
      const t = s.slice(0, n).trim(); let v = null;
      if (/^\d+(\.\d+)?$/.test(t) || /^\.\d+$/.test(t)) v = parseFloat(t);
      else { const m = t.match(/^(\d+)\s+(\d+)\/(\d+)$/); if (m && +m[3]) v = +m[1] + m[2] / m[3]; }
      if (v !== null) d = v;
    }
    if (d === null || !isNum(sl) || !isNum(spm)) return null;
    return 0.1166 * d * d * spm * sl;
  }
  function splitSL(slspm) {
    const s = String(slspm || ''), i = s.indexOf('/');
    if (i < 0) return { sl: null, spm: null, slTxt: '—', spmTxt: '—' };
    const slTxt = s.slice(0, i).trim(), spmTxt = s.slice(i + 1).trim();
    const sl = parseFloat(slTxt.replace(/"/g, '')), spm = parseFloat(spmTxt.replace(/"/g, ''));
    return { sl: isFinite(sl) ? sl : null, spm: isFinite(spm) ? spm : null, slTxt, spmTxt };
  }
  function rowHTML(label, t, y, dec, kind) {
    const f = v => kind === 'pct' ? pct(v) : fmt(v, dec);
    const diff = (isNum(t) && isNum(y)) ? t - y : null;
    let cls = '';
    if (isNum(diff) && kind !== 'neutral' && kind !== 'pct') cls = diff > 0.0001 ? 'pos' : diff < -0.0001 ? 'neg' : '';
    const dTxt = !isNum(diff) ? '—' : kind === 'pct' ? (diff >= 0 ? '+' : '') + fmt(diff * 100, 1) + ' %' : (diff > 0 ? '+' : '') + fmt(diff, dec);
    return '<tr><td>' + label + '</td><td><b>' + f(t) + '</b></td><td>' + f(y) + '</td><td class="' + cls + '">' + dTxt + '</td></tr>';
  }
  const kv = rows => rows.map(r => '<tr><td>' + r[0] + '</td><td>' + r[1] + '</td></tr>').join('');

  async function showWell() {
    const err = $('well-err'), btn = $('btn-show');
    show(err, false);
    if (!META) return;
    const key = normKey($('in-well').value);
    if (!key) { err.textContent = 'Please type a well name, e.g. ISS-319'; show(err, true); return; }
    const entry = WELLMAP[key];
    if (!entry) { err.textContent = 'Well "' + key + '" was not found in the database.'; show(err, true); show($('well-out'), false); return; }
    document.activeElement && document.activeElement.blur();

    btn.disabled = true; btn.textContent = 'Loading…';
    let W;
    try { W = await getJSON('data/wells/' + encodeURIComponent(entry.file)); }
    catch (e) {
      err.textContent = 'Could not load well data – check your internet connection.'; show(err, true);
      return;
    } finally { btn.disabled = false; btn.textContent = 'Show Well Data'; }

    const T = W.today || {}, Y = W.yesterday || {};
    $('wh-name').textContent = W.name;
    $('wh-sub').textContent = 'Today: ' + isoToNice(T._date) + ' · Yesterday: ' + isoToNice(Y._date);
    const st = String(T.status || '—'), bd = $('wh-status');
    bd.textContent = st;
    bd.className = 'badge' + (/producer/i.test(st) ? ' ok' : /(shut|down|off|abandon)/i.test(st) ? ' off' : '');

    const S = splitSL(T.slspm), cap = pumpCapacity(T.pump, S.sl, S.spm);
    const fillT = (cap && isNum(T.bfpd)) ? T.bfpd / cap : null, fillY = (cap && isNum(Y.bfpd)) ? Y.bfpd / cap : null;
    $('t-prod').innerHTML = '<tr><th>Parameter</th><th>Today</th><th>Yesterday</th><th>Deferrals</th></tr>' +
      rowHTML('Hrs. on Status', T.hrs, Y.hrs, 0) + rowHTML('BFPD', T.bfpd, Y.bfpd, 1) +
      rowHTML('WC', T.wc, Y.wc, 1, 'pct') + rowHTML('BOPD', T.bopd, Y.bopd, 1) +
      rowHTML('FL', T.dfl, Y.dfl, 0, 'neutral') + rowHTML('Pump fill', fillT, fillY, 1, 'pct');
    $('t-mech').innerHTML = kv([['Surface Unit', fmt(T.unit)], ['Motor HP', fmt(T.hp)], ['SL', S.slTxt || '—'],
      ['SPM', S.spmTxt || '—'], ['Pump Size', fmt(T.pump)], ['Pump capacity', isNum(cap) ? fmt(cap, 1) + ' bbl/d' : '—']]);
    $('t-geo').innerHTML = kv([['Block', fmt(T.block)], ['Formation', fmt(T.formation)]]);
    const c = W.cum, sor = c.oil ? c.steam / c.oil : null;
    $('t-cum').innerHTML = kv([['Cum. Oil (bbl)', fmt(c.oil)], ['Cum. Water (bbl)', fmt(c.water)],
      ['Cum. Steam (bbl)', fmt(c.steam)], ['Cum. SOR', isNum(sor) ? fmt(sor, 2) : '—']]);

    show($('well-out'), true);
    drawCharts(W);
    setTimeout(() => $('well-out').scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
  }

  /* ---------- charts ---------- */
  function series(W, field, opts) {
    const out = [];
    for (let i = 0; i < W.t.length; i++) {
      const y = W[field][i];
      if (y === null || y === undefined) { if (!opts || !opts.skip) out.push({ x: serialToMs(W.t[i]), y: null }); continue; }
      if (opts && opts.dropZero && y === 0) continue;
      out.push({ x: serialToMs(W.t[i]), y });
    }
    return out;
  }
  const ds = (label, data, color, axis, extra) => Object.assign({ label, data, borderColor: color, backgroundColor: color,
    yAxisID: axis, borderWidth: 1.6, pointRadius: 0, pointHitRadius: 6, tension: 0, spanGaps: false }, extra || {});
  function makeChart(id, datasets, yL, yR, xMin, xMax) {
    const grid = 'rgba(138,151,173,.12)', tick = '#8a97ad';
    return new Chart($(id), {
      type: 'line', data: { datasets },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false, parsing: false, normalized: true,
        interaction: { mode: 'nearest', axis: 'x', intersect: false },
        plugins: {
          legend: { labels: { color: '#e8edf5', boxWidth: 12, boxHeight: 3, font: { size: 11 } } },
          tooltip: { callbacks: { title: it => it.length ? msToDay(it[0].parsed.x) : '' } }
        },
        scales: {
          x: { type: 'linear', min: xMin, max: xMax, grid: { color: grid }, ticks: { color: tick, maxRotation: 0, autoSkipPadding: 14, callback: v => msToLabel(v) } },
          yL: { position: 'left', beginAtZero: true, grid: { color: grid }, ticks: { color: tick }, title: { display: true, text: yL, color: tick } },
          yR: { position: 'right', beginAtZero: true, grid: { drawOnChartArea: false }, ticks: { color: tick }, title: { display: true, text: yR, color: tick } }
        }
      }
    });
  }
  function drawCharts(W) {
    charts.forEach(c => c.destroy()); charts = [];
    if (!W.t.length) return;
    const x0 = serialToMs(W.t[0]), x1 = serialToMs(W.t[W.t.length - 1]);
    $('c1-title').textContent = W.name + ' Production Performance';
    $('c2-title').textContent = W.name + ' Gross Rate & DFL';
    $('c3-title').textContent = W.name + ' BOPD & Salinity';
    charts.push(makeChart('c1', [ds('Gross Rate', series(W, 'g'), '#3fa9f5', 'yL'), ds('Oil Rate', series(W, 'o'), '#35c98a', 'yL'),
      ds('WC', series(W, 'wc'), '#a78bfa', 'yR'), ds('WHT', series(W, 'wht'), '#ff6b6b', 'yR')], 'BFPD / BOPD', 'WC % / WHT °C', x0, x1));
    charts.push(makeChart('c2', [ds('Gross Rate', series(W, 'g'), '#3fa9f5', 'yL'), ds('DFL', series(W, 'dfl'), '#d4a21c', 'yR')], 'BFPD', 'DFL', x0, x1));
    charts.push(makeChart('c3', [ds('BOPD', series(W, 'o'), '#35c98a', 'yL'),
      ds('Salinity', series(W, 'sal', { skip: true, dropZero: true }), '#d4a21c', 'yR', { pointRadius: 2.5, borderWidth: 1.2, spanGaps: true })],
      'BOPD', 'Salinity (ppm)', x0, x1));
  }

  /* =====================================================================
   *  3) TOP 30 WELLS (highest BOPD – latest day)
   * ===================================================================== */
  let loadingTop = false;
  async function loadTop() {
    if (loadingTop) return;
    loadingTop = true; $('btn-top-sync').disabled = true;
    $('top-msg').textContent = 'Connecting…';
    try {
      const D = await getJSON('data/top30.json');
      $('top-date').textContent = isoToNice(D.date);
      const total = D.wells.reduce((a, r) => a + (r.bopd || 0), 0);
      $('t-top').innerHTML = '<tr><th>#</th><th>Well</th><th>BOPD</th><th>BFPD</th><th>WC</th></tr>' +
        D.wells.map((r, i) => '<tr class="top-row" data-w="' + r.well + '"><td>' + (i + 1) + '</td><td><b>' + r.well +
          '</b><br><small>' + fmt(r.block) + ' · ' + fmt(r.formation) + '</small></td><td class="pos"><b>' + fmt(r.bopd, 1) +
          '</b></td><td>' + fmt(r.bfpd, 1) + '</td><td>' + pct(r.wc) + '</td></tr>').join('');
      $('top-total').innerHTML = 'Total TOP 30: <b>' + fmt(total, 1) + ' BOPD</b>';
      $('t-top').querySelectorAll('.top-row').forEach(tr =>
        tr.onclick = () => { location.hash = '#/wells/' + encodeURIComponent(tr.dataset.w); });
      $('top-msg').textContent = 'Tap a well to open its data' + (navigator.onLine ? '' : ' · offline (saved copy)');
    } catch (e) {
      console.error(e);
      $('top-msg').textContent = e.message === 'NOT_FOUND'
        ? 'TOP 30 list has not been published yet (run the "Update data & deploy" action on GitHub).'
        : 'No internet connection – connect and press ⟳.';
    } finally { loadingTop = false; $('btn-top-sync').disabled = false; }
  }

  /* ---------- init ---------- */
  document.addEventListener('DOMContentLoaded', () => {
    buildTanks();
    $('btn-calc').onclick = calcTest;
    ['in-cm', 'in-hrs'].forEach(id => $(id).addEventListener('keydown', e => { if (e.key === 'Enter') calcTest(); }));
    $('btn-show').onclick = showWell;
    $('in-well').addEventListener('keydown', e => { if (e.key === 'Enter') showWell(); });
    $('btn-sync').onclick = loadMeta;
    $('btn-top-sync').onclick = loadTop;
    route();
    if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  });
})();
