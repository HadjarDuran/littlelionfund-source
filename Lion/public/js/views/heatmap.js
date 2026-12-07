// ---------------------------------------------------------------------------
// views/heatmap.js: "Holdings heatmap", a treemap of the fund's stocks.
// Box size = the stock's share of the fund's invested money (the Portfolio
// Weight column). Colour = how it did over the chosen period. Used on the
// Overview; heatmapCard(host) can go on any page.
// ---------------------------------------------------------------------------

const HM_METRICS = [
  // [key, label, colour scale (|%| at which the colour is full), phrase]
  ['day', 'Today', 3, 'today'],
  ['1m', '1M', 10, 'over the last month'],
  ['ytd', 'YTD', 25, 'this year'],
  ['gain', 'Since bought', 60, 'since the fund bought it'],
];
const hmState = store.get('llf_heatmap', { m: 'day', g: 'stocks' });
const usd0 = n => (n < 0 ? MINUS : '+') + fmt.usd(Math.abs(Math.round(n)), 0);

// A position's % change and $ change over the chosen period. Price change
// only: dividends aren't included, the same as the rest of the dashboard.
function hmValue(p, m) {
  if (!p.hasPrice) return { r: null, usd: null };
  if (m === 'day') return p.pc ? { r: p.dayPct, usd: p.dayChg } : { r: null, usd: null };
  if (m === 'gain') return { r: p.pnlPct, usd: p.pnl };
  let r = null;
  if (m === '1m') r = trailingReturn(p.t, p.price, 1);
  if (m === 'ytd') {
    const h = histOf(p.t);
    if (h) {
      const i = bisectDate(h, `${+dt.today().slice(0, 4) - 1}-12-31`, 'date');
      if (i >= 0 && h[i].close > 0) r = (p.price / h[i].close - 1) * 100;
    }
  }
  return r == null ? { r: null, usd: null } : { r, usd: p.val - p.val / (1 + r / 100) };
}

// Grey at 0, deepening to green or red. Every step is dark enough for white
// text in light and dark themes.
const HM_NEUTRAL = [60, 66, 80], HM_POS = [21, 128, 61], HM_NEG = [185, 35, 35];
function hmColor(r, scale) {
  if (r == null || !isFinite(r)) return 'rgb(52,57,68)';
  const k = Math.pow(Math.min(1, Math.abs(r) / scale), 0.7), to = r >= 0 ? HM_POS : HM_NEG;
  const c = HM_NEUTRAL.map((n, i) => Math.round(n + (to[i] - n) * k));
  return `rgb(${c.join(',')})`;
}

function heatmapCard(host) {
  if (!host) return { destroy() { } };
  host.innerHTML = `<div class="card-h" style="row-gap:10px"><div><div class="card-t">${icon('layout-grid')}Holdings heatmap</div>
      <div class="card-sub" id="hm-sub"></div></div><div class="spacer"></div>
      <div id="hm-g"></div><div id="hm-m"></div></div>
    <div class="card-b" style="padding-top:12px"><div class="hm" id="hm" role="list" aria-label="Holdings heatmap"></div>
      <div class="hm-foot"><div class="hm-sum" id="hm-sum"></div><div class="hm-scale" id="hm-scale"></div></div></div>
    <div class="hm-tip" id="hm-tip" aria-hidden="true"></div>`;
  const box = $('#hm', host), tip = $('#hm-tip', host);
  let lastW = 0, loadingHist = false;

  const draw = () => {
    tip.classList.remove('on'); // the tile under it is about to be replaced
    const M = HM_METRICS.find(x => x[0] === hmState.m) || HM_METRICS[0];
    const [mk, , scale, phrase] = M;
    $('#hm-m', host).innerHTML = seg('hmm', HM_METRICS.map(x => [x[0], x[1]]), mk);
    $('#hm-g', host).innerHTML = seg('hmg', [['stocks', 'Stocks'], ['sectors', 'By sector']], hmState.g);
    onSeg(host, 'hmm', v => { hmState.m = v; store.set('llf_heatmap', hmState); draw(); });
    onSeg(host, 'hmg', v => { hmState.g = v; store.set('llf_heatmap', hmState); draw(); });
    $('#hm-sub', host).textContent = `Box size = share of the fund's stocks. Colour = price change ${phrase}.`;

    // A stock whose quote hasn't arrived yet is sized by its last daily close
    // (or, failing that, its cost) and shown grey.
    const lastClose = t => { const h = histOf(t); return h && h.length ? h[h.length - 1].close : 0; };
    const pos = positions().map(p => ({ ...p, ...hmValue(p, mk), v: p.val > 0 ? p.val : (lastClose(p.t) * p.sh || p.cost) })).filter(p => p.v > 0);
    const W = box.clientWidth; lastW = W;
    if (!pos.length || !W) { box.style.height = '160px'; box.innerHTML = `<div class="empty">${icon('layout-grid')}<div>Waiting for prices…</div></div>`; $('#hm-sum', host).innerHTML = ''; return; }
    const H = Math.round(W < 640 ? Math.min(620, W * 1.25) : Math.max(380, Math.min(580, W * 0.5)));
    box.style.height = H + 'px';
    const GAP = W < 640 ? 3 : 4;
    const tiles = [], heads = [];
    if (hmState.g === 'sectors') {
      const secs = {};
      for (const p of pos) (secs[p.s || 'Other'] || (secs[p.s || 'Other'] = { s: p.s || 'Other', v: 0, list: [] })).list.push(p);
      Object.values(secs).forEach(o => { o.v = o.list.reduce((a, p) => a + p.v, 0); });
      for (const r of squarify(Object.values(secs), 0, 0, W, H)) {
        const o = r.item, HEAD = r.h > 64 && r.w > 60 ? 22 : 0;
        const known = o.list.filter(p => p.usd != null), usd = known.reduce((a, p) => a + p.usd, 0);
        const base = known.reduce((a, p) => a + p.v - p.usd, 0), rr = base > 0 ? usd / base * 100 : null;
        heads.push({ x: r.x, y: r.y, w: r.w, h: r.h, head: HEAD, s: o.s, r: rr, n: o.list.length });
        squarify(o.list, r.x + GAP / 2, r.y + HEAD + GAP / 2, r.w - GAP, r.h - HEAD - GAP).forEach(t => tiles.push(t));
      }
    } else squarify(pos, 0, 0, W, H).forEach(t => tiles.push(t));

    const eq = pos.reduce((a, p) => a + p.v, 0);
    box.innerHTML = heads.map(g => `<div class="hm-sec" style="left:${g.x + GAP / 2}px;top:${g.y + GAP / 2}px;width:${g.w - GAP}px;height:${g.h - GAP}px">${g.head ? `<div class="hm-sec-h"><span>${esc(SECTORS[g.s]?.short || g.s)}</span>${g.r != null ? `<b>${fmt.pct(g.r, 1)}</b>` : ''}</div>` : ''}</div>`).join('')
      + tiles.map(({ item: p, x, y, w, h }, i) => {
        const tw = w - GAP, th = h - GAP, area = tw * th;
        // Sizes fit the text: "−12.34%" needs about 84 px at md, 62 px at sm.
        const size = tw >= 120 && th >= 96 && area > 16000 ? 'lg' : tw >= 86 && th >= 68 ? 'md' : tw >= 62 && th >= 44 ? 'sm' : tw >= 12 + p.t.length * 7.5 && th >= 20 ? 'xs' : 'none';
        const logoAt = !logoKey(p.t) ? '' : size === 'lg' ? (tw >= 150 ? 'tr' : 'bl') : size === 'md' && th >= 100 ? 'bl' : size === 'md' && tw >= 130 ? 'tr' : '';
        const pct = p.r == null ? '—' : fmt.pct(p.r, 2);
        const arrow = p.r == null || Math.abs(p.r) < 0.005 ? '' : `<span class="hm-arr">${icon(p.r > 0 ? 'arrow-up' : 'arrow-down', 'xs')}</span>`;
        const name = (p.n || '').replace(/,? (Inc|Corp|Corporation|Co|Company|Ltd|plc|Holdings|Class [A-C])\.?$/i, '');
        return `<a class="hm-t ${size}${logoAt === 'tr' ? ' has-tr' : ''}" role="listitem" href="#/stock/${encodeURIComponent(p.t)}" data-i="${i}"
          style="left:${x + GAP / 2}px;top:${y + GAP / 2}px;width:${tw}px;height:${th}px;background:${hmColor(p.r, scale)};--d:${Math.min(i, 30) * 14}ms"
          aria-label="${esc(`${p.t}${name ? ' ' + name : ''}: ${pct} ${phrase}, ${(p.v / eq * 100).toFixed(1)}% of the fund's stocks`)}">
          ${size === 'none' ? '' : `<div class="hm-tx"><div class="hm-tk">${esc(p.t)}</div>${size === 'lg' || (size === 'md' && th >= 88 && tw >= 110) ? `<div class="hm-nm">${esc(name)}</div>` : ''}${size !== 'xs' ? `<div class="hm-pc">${pct}${(size === 'lg' || size === 'md') && tw >= 120 ? arrow : ''}</div>` : ''}</div>`}
          ${logoAt ? `<span class="hm-logo ${logoAt}"><img src="/logos/${logoKey(p.t)}.png" alt="" loading="lazy" decoding="async" draggable="false"/></span>` : ''}
        </a>`;
      }).join('');

    // Tooltip
    const show = (a, e) => {
      const p = tiles[+a.dataset.i]?.item; if (!p) return;
      tip.innerHTML = `<div class="row" style="gap:10px;margin-bottom:8px">${tkLogo(p.t, 30)}<div style="min-width:0"><div class="strong">${esc(p.t)}</div><div class="muted" style="font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:190px">${esc(p.n || '')}</div></div></div>
        <div class="tip-row"><span class="nm">${esc(M[1])}</span><b class="${signCls(p.r)}">${p.r == null ? '—' : fmt.pct(p.r, 2)}${p.usd != null ? ` · ${fmt.usdSigned(p.usd)}` : ''}</b></div>
        <div class="tip-row"><span class="nm">Price</span><b>${p.hasPrice ? fmt.usd(p.price) : 'loading…'}</b></div>
        <div class="tip-row"><span class="nm">Value</span><b>${p.hasPrice ? fmt.usd(p.val, 0) : '≈ ' + fmt.usd(p.v, 0)}</b></div>
        <div class="tip-row"><span class="nm">Weight</span><b>${(p.v / eq * 100).toFixed(1)}%</b></div>
        <div class="tip-row"><span class="nm">Shares</span><b>${fmt.shares(p.sh)}</b></div>`;
      place(e);
      tip.classList.add('on');
    };
    const place = e => {
      const hb = host.getBoundingClientRect(), tw = tip.offsetWidth, th = tip.offsetHeight;
      let lx = e.clientX - hb.left + 14, ly = e.clientY - hb.top + 14;
      if (lx + tw > hb.width - 6) lx = e.clientX - hb.left - tw - 14;
      if (ly + th > hb.height - 6) ly = e.clientY - hb.top - th - 14;
      tip.style.left = Math.max(6, lx) + 'px'; tip.style.top = Math.max(6, ly) + 'px';
    };
    $$('.hm-t', box).forEach(a => {
      a.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') show(a, e); });
      a.addEventListener('pointermove', e => { if (e.pointerType === 'mouse') place(e); });
      a.addEventListener('pointerleave', () => tip.classList.remove('on'));
      a.addEventListener('focus', () => { const r = a.getBoundingClientRect(); show(a, { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }); });
      a.addEventListener('blur', () => tip.classList.remove('on'));
    });

    // Summary: what moved the fund over the period, in dollars.
    const known = pos.filter(p => p.usd != null);
    const sumEl = $('#hm-sum', host);
    if (!known.length) { sumEl.innerHTML = `<span class="muted">${mk === 'day' ? 'Waiting for today\'s prices…' : 'Loading price history…'}</span>`; }
    else {
      const up = known.filter(p => p.r > 0).length, tot = known.reduce((a, p) => a + p.usd, 0);
      const base = known.reduce((a, p) => a + p.v - p.usd, 0);
      const by = [...known].sort((a, b) => b.usd - a.usd);
      const fmtP = p => `<a href="#/stock/${encodeURIComponent(p.t)}" class="strong">${esc(p.t)}</a> <span class="${signCls(p.usd)}">${usd0(p.usd)} (${fmt.pct(p.r, 1)})</span>`;
      const best = by.filter(p => p.usd > 0).slice(0, 3), worst = by.filter(p => p.usd < 0).reverse().slice(0, 3);
      sumEl.innerHTML = `<div><b>${up} of ${known.length}</b> up ${phrase}. The stocks together: <b class="${signCls(tot)}">${usd0(tot)}${base > 0 ? ` (${fmt.pct(tot / base * 100, 2)})` : ''}</b>${known.length < pos.length ? ` <span class="muted">(${pos.length - known.length} without ${mk === 'day' ? 'a price yet' : 'enough price history'})</span>` : ''}.</div>
        ${best.length ? `<div>Helped most: ${best.map(fmtP).join(', ')}.</div>` : ''}
        ${worst.length ? `<div>Hurt most: ${worst.map(fmtP).join(', ')}.</div>` : ''}`;
    }
    $('#hm-scale', host).innerHTML = `<span>${fmt.pct(-scale, 0)}</span><i style="background:linear-gradient(90deg,${hmColor(-scale, scale)},${hmColor(-scale / 3, scale)},${hmColor(0, scale)},${hmColor(scale / 3, scale)},${hmColor(scale, scale)})"></i><span>${fmt.pct(scale, 0)}</span>`;
    // 1M and YTD need each stock's daily prices: load the missing ones, then redraw once.
    const need = mk === '1m' || mk === 'ytd' ? pos.filter(p => !histOf(p.t) && !S.histErr[p.t]).map(p => p.t) : [];
    if (need.length && !loadingHist) {
      loadingHist = true;
      Promise.allSettled(need.map(t => getHist(t))).then(() => { loadingHist = false; if (document.body.contains(box)) draw(); });
    }
  };

  draw();
  const ro = new ResizeObserver(debounce(() => { if (Math.abs(box.clientWidth - lastW) > 2) draw(); }, 120));
  ro.observe(box);
  return { destroy() { ro.disconnect(); }, draw };
}
