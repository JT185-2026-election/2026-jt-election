// Small DOM + chart toolkit. All text goes in via textContent (data is untrusted).
import { partyColor, partyShort, partyDarkText, partyText, fmt, pct, signed } from './data.js?v=20261130225246';

// ---- DOM helper -------------------------------------------------------------
export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs)
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'text') el.textContent = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
export const svgEl = (tag, attrs = {}) => {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
  return el;
};

// ---- tooltip ----------------------------------------------------------------
const tipEl = () => document.getElementById('tooltip');
/** tip = {title, sub?, rows:[{color?, label, value}]} */
export function showTip(evt, tip) {
  const el = tipEl();
  el.replaceChildren(
    h('div', { class: 'tt-title', text: tip.title }),
    tip.sub ? h('div', { class: 'tt-sub', text: tip.sub }) : null,
    ...(tip.rows || []).map((r) =>
      h('div', { class: 'tt-row' }, h('i', { style: { background: r.color || 'transparent' } }), h('span', { text: r.label }), h('b', { text: r.value })),
    ),
  );
  el.classList.add('on');
  moveTip(evt);
}
export function moveTip(evt) {
  const el = tipEl();
  let x, y;
  if (evt.clientX != null && evt.type !== 'focus') { x = evt.clientX; y = evt.clientY; }
  else { const r = evt.target.getBoundingClientRect(); x = r.left + r.width / 2; y = r.top; }
  const w = el.offsetWidth, hh = el.offsetHeight;
  if (evt.above) {
    // touch: centre above the finger so it isn't covered
    const l = Math.min(Math.max(8, x - w / 2), window.innerWidth - w - 8);
    el.style.left = `${l}px`;
    el.style.top = `${y - hh - 48 > 8 ? y - hh - 48 : y + 48}px`;
    return;
  }
  let left = x + 14, top = y + 14;
  if (left + w > window.innerWidth - 8) left = x - w - 14;
  if (top + hh > window.innerHeight - 8) top = y - hh - 14;
  el.style.left = `${Math.max(8, left)}px`;
  el.style.top = `${Math.max(8, top)}px`;
}
export const hideTip = () => tipEl().classList.remove('on');
// Touch devices emulate hover on tap (enter → leave → focus), which makes tooltips flash.
// So: mouse = hover; touch = a tap shows it and it stays until you tap elsewhere or scroll.
let lastTouch = 0;
const fromTouch = () => Date.now() - lastTouch < 900;
document.addEventListener('pointerdown', (e) => {
  if (e.pointerType !== 'touch') return;
  lastTouch = Date.now();
  if (!e.target.closest('[data-tip]')) hideTip();
}, true);
document.addEventListener('pointerup', (e) => { if (e.pointerType === 'touch') lastTouch = Date.now(); }, true);
window.addEventListener('scroll', hideTip, { passive: true });

/** Attach hover / keyboard focus / tap tooltip to an element. */
export function tipOn(el, getTip) {
  el.setAttribute('data-tip', '');
  const mouse = (fn) => (e) => { if (e.pointerType !== 'touch') fn(e); };
  el.addEventListener('pointerenter', mouse((e) => showTip(e, getTip())));
  el.addEventListener('pointermove', mouse(moveTip));
  el.addEventListener('pointerleave', mouse(hideTip));
  el.addEventListener('focus', (e) => { if (!fromTouch()) showTip(e, getTip()); });
  el.addEventListener('blur', () => { if (!fromTouch()) hideTip(); });
  // maps handle touch themselves (tap = open, long-press = peek)
  if (!el.classList.contains('area') && !el.matches?.('path'))
    el.addEventListener('click', (e) => { if (fromTouch()) showTip({ clientX: e.clientX, clientY: e.clientY, above: true, target: el }, getTip()); });
  return el;
}

/** Phone long-press on a map = mouse hover. Sliding the finger moves the peek to other areas. */
function longPress(svg, tips) {
  let timer = null, peeking = false, start = null, current = null, suppressUntil = 0;
  const root = document.documentElement;
  const peek = (path, x, y) => {
    if (current && current !== path) current.classList.remove('hl');
    current = path;
    path.classList.add('hl');
    showTip({ clientX: x, clientY: y, above: true, target: path }, tips.get(path)());
  };
  const clearHl = () => { current?.classList.remove('hl'); current = null; };
  const end = (e) => {
    clearTimeout(timer);
    root.classList.remove('peeking');
    if (peeking) {
      if (e.cancelable) e.preventDefault(); // don't turn the release into a tap
      suppressUntil = Date.now() + 700;
      peeking = false;
    }
  };
  svg.addEventListener('touchstart', (e) => {
    clearTimeout(timer);
    clearHl();
    peeking = false;
    suppressUntil = 0;
    const path = e.target.closest('path.area');
    if (!path || e.touches.length !== 1 || !tips.has(path)) return;
    start = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    root.classList.add('peeking'); // blocks text selection while the finger is down
    timer = setTimeout(() => { peeking = true; window.getSelection()?.removeAllRanges(); peek(path, start.x, start.y); }, 350);
  }, { passive: true });
  svg.addEventListener('touchmove', (e) => {
    const t = e.touches[0];
    if (peeking) {
      e.preventDefault(); // keep the page still while exploring the map
      const over = document.elementFromPoint(t.clientX, t.clientY)?.closest('path.area');
      if (over && tips.has(over)) peek(over, t.clientX, t.clientY);
    } else if (start && Math.hypot(t.clientX - start.x, t.clientY - start.y) > 9) {
      clearTimeout(timer); // it's a scroll
    }
  }, { passive: false });
  svg.addEventListener('touchend', end, { passive: false });
  svg.addEventListener('touchcancel', end, { passive: false });
  svg.addEventListener('contextmenu', (e) => { if (fromTouch() || peeking) e.preventDefault(); });
  return () => Date.now() < suppressUntil;
}

// ---- party bits ---------------------------------------------------------------
export const chip = (party, label, lg) =>
  h('span', { class: `chip${lg ? ' lg' : ''}` }, h('i', { style: { background: partyColor(party) } }), label ?? partyShort(party));
export const legend = (parties) => h('div', { class: 'legend' }, parties.map((p) => chip(p)));

// ---- segmented bar (one whole, split into parts) ------------------------------
/** parts: [{party, value, label?}] */
export function segBar(parts, { thin = false, total, unit = '席', showPct = false } = {}) {
  const sum = total ?? parts.reduce((s, p) => s + p.value, 0);
  const bar = h('div', { class: `segbar${thin ? ' thin' : ''}`, role: 'img' });
  bar.setAttribute('aria-label', parts.map((p) => `${partyShort(p.party)} ${fmt(p.value)}${unit}`).join('、'));
  for (const p of parts) {
    if (!p.value) continue;
    const share = (p.value / sum) * 100;
    const seg = h('div', {
      class: partyDarkText(p.party) ? 'dark-text' : '',
      style: { flex: `${p.value} 1 0`, background: partyColor(p.party) },
      tabindex: 0,
    });
    if (!thin) {
      const txt = showPct ? pct(share, 0) : fmt(p.value);
      seg.dataset.label = txt;
    }
    tipOn(seg, () => ({ title: p.label || partyShort(p.party), rows: [{ color: partyColor(p.party), label: unit === '票' ? '得票' : '席次', value: `${fmt(p.value)} ${unit}` }, { label: '占比', value: pct(share) }] }));
    bar.append(seg);
  }
  if (!thin) requestAnimationFrame(() => fitLabels(bar));
  return bar;
}
/** Only print a label inside a segment when it fits with padding. */
function fitLabels(bar) {
  for (const seg of bar.children) {
    const t = seg.dataset.label;
    if (!t) continue;
    const probe = h('span', { text: t, style: { visibility: 'hidden', position: 'absolute' } });
    seg.append(probe);
    const fits = probe.offsetWidth + 14 <= seg.offsetWidth;
    probe.remove();
    seg.textContent = fits ? t : '';
  }
}
window.addEventListener('resize', () => document.querySelectorAll('.segbar:not(.thin)').forEach(fitLabels));

// ---- ranked horizontal bars ------------------------------------------------------
/** rows: [{label (node|string), value, color, valueText?, tip?}] */
export function hbars(rows, { max } = {}) {
  const m = max ?? Math.max(...rows.map((r) => r.value), 1);
  const wrap = h('div', { class: 'hbars' });
  for (const r of rows) {
    const bar = h('div', { class: 'bar', style: { width: `${(r.value / m) * 100}%`, background: r.color } });
    const track = h('div', { class: 'track', tabindex: r.tip ? 0 : null }, bar);
    if (r.tip) tipOn(track, r.tip);
    wrap.append(h('div', { class: 'lab' }, r.label), track, h('div', { class: 'val', text: r.valueText ?? fmt(r.value) }));
  }
  return wrap;
}

// ---- stacked rows (composition per row) -------------------------------------------
/** rows: [{label, total, parts:[{party, value}]}] ; widths scale to maxTotal */
export function stackRows(rows, { scale = 'abs', unit = '席' } = {}) {
  const max = Math.max(...rows.map((r) => r.total), 1);
  const wrap = h('div', { class: 'stackrows' });
  for (const r of rows) {
    const bar = h('div', { class: 'bar', style: { width: scale === 'abs' ? `${(r.total / max) * 100}%` : '100%' } });
    for (const p of r.parts) {
      if (!p.value) continue;
      const seg = h('div', { style: { flex: `${p.value} 1 0`, background: partyColor(p.party) }, tabindex: 0 });
      tipOn(seg, () => ({
        title: typeof r.label === 'string' ? r.label : r.label.textContent,
        rows: r.parts.filter((x) => x.value).map((x) => ({ color: partyColor(x.party), label: partyShort(x.party), value: `${fmt(x.value)} ${unit}` })),
      }));
      bar.append(seg);
    }
    wrap.append(h('div', { class: 'lab' }, r.label), bar, h('div', { class: 'tot', text: r.totalText ?? `${fmt(r.total)} ${unit}` }));
  }
  return wrap;
}

// ---- diverging bars (two parties, margin) ------------------------------------------
/** rows: [{label, value (signed: + = right), color, text, tip}] */
export function diverge(rows, { leftLabel, rightLabel, max } = {}) {
  const m = max ?? Math.max(...rows.map((r) => Math.abs(r.value)), 1);
  const wrap = h('div', { class: 'diverge' });
  wrap.append(h('div'), h('div', { class: 'axis-lab', style: { textAlign: 'right', paddingRight: '8px' }, text: leftLabel }), h('div', { class: 'axis-lab', style: { paddingLeft: '8px' }, text: rightLabel }), h('div'));
  for (const r of rows) {
    const w = `${(Math.abs(r.value) / m) * 100}%`;
    const left = h('div', { class: 'side left' }, r.value < 0 ? h('div', { class: 'b', style: { width: w, background: r.color } }) : null);
    const right = h('div', { class: 'side right' }, r.value >= 0 ? h('div', { class: 'b', style: { width: w, background: r.color } }) : null);
    [left, right].forEach((s) => { s.tabIndex = 0; if (r.tip) tipOn(s, r.tip); });
    wrap.append(h('div', { class: 'l' }, r.label), left, right, h('div', { class: 'v', text: r.text }));
  }
  return wrap;
}

// ---- seats per party, ranked bars -------------------------------------------------
export function seatBars(parts) {
  const total = parts.reduce((a, p) => a + p.value, 0) || 1;
  return hbars([...parts].sort((a, b) => b.value - a.value).map((p) => ({
    label: chip(p.party), value: p.value, color: partyColor(p.party),
    valueText: `${fmt(p.value)} 席（${pct((p.value / total) * 100)}）`,
  })));
}

// ---- dot grid (one dot per seat) --------------------------------------------------
export function seatDots(parts) {
  const wrap = h('div', { class: 'dots', role: 'img' });
  wrap.setAttribute('aria-label', parts.map((p) => `${partyShort(p.party)} ${p.value} 席`).join('、'));
  for (const p of parts) for (let i = 0; i < p.value; i++) wrap.append(h('i', { style: { background: partyColor(p.party) } }));
  return wrap;
}

// ---- choropleth map ----------------------------------------------------------------
/**
 * geo: from loadGeo(). opts:
 *  fill(code8) -> {color, opacity | tint} | null   (code8 = county5 + town3)
 *  tip(code8, props) -> tip obj
 *  onClick(code8, props)
 *  county: restrict to one county code (zoom)
 *  aspect: height / width
 */
export function drawMap(container, geo, opts) {
  const W = 600;
  const byCounty = opts.level === 'county';
  const feats = byCounty ? geo.counties.features : opts.county ? geo.towns.features.filter((f) => f.properties.COUNTYCODE === opts.county) : geo.towns.features;
  const fc = { type: 'FeatureCollection', features: feats };
  const proj = d3.geoIdentity().fitWidth(W - 8, fc);
  const path = d3.geoPath(proj);
  const [[x0, y0], [x1, y1]] = path.bounds(fc);
  const Hh = Math.ceil(y1 - y0 + 8);
  proj.translate([proj.translate()[0] + 4 - x0 + (W - 8 - (x1 - x0)) / 2, proj.translate()[1] + 4 - y0]);
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${Hh}`, role: 'img', 'aria-label': opts.label || '地圖' });
  const g = svgEl('g');
  svg.append(g);
  const els = new Map();
  const tips = new Map();
  const wasPeek = longPress(svg, tips);
  for (const f of feats) {
    const code = byCounty ? f.properties.COUNTYCODE : f.properties.TOWNCODE;
    const st = opts.fill(code, f.properties);
    const p = svgEl('path', { d: path(f), class: 'area', tabindex: 0 });
    p.style.fill = !st ? 'var(--surface-3)' : st.tint != null ? tint(st.color, st.tint) : st.color;
    if (st && st.opacity != null) p.style.fillOpacity = st.opacity;
    if (opts.tip) {
      const get = () => opts.tip(code, f.properties);
      tips.set(p, get);
      tipOn(p, get);
    }
    if (opts.onClick) {
      p.addEventListener('click', () => { if (wasPeek()) return; hideTip(); opts.onClick(code, f.properties); });
      p.addEventListener('keydown', (e) => { if (e.key === 'Enter') { hideTip(); opts.onClick(code, f.properties); } });
    }
    if (opts.selected && opts.selected === code) p.classList.add('sel');
    els.set(code, p);
    g.append(p);
  }
  // draw the selected area last so its outline sits on top
  if (opts.selected && els.get(opts.selected)) g.append(els.get(opts.selected));
  if (!opts.county) {
    if (!byCounty) g.append(svgEl('path', { d: path(geo.countyMesh), class: 'county-line' }));
    for (const f of geo.insets.features) g.append(svgEl('path', { d: path(f), class: 'inset' }));
  }
  const wrap = h('div', { class: `mapwrap${opts.county ? ' county' : ''}` }, svg);
  if (opts.onClick) wrap.prepend(h('p', { class: 'map-hint', text: '點擊地區可跳至該區詳情・長按可顯示細節' }));
  container.replaceChildren(wrap);
  return {
    highlight(codes) {
      wrap.classList.toggle('dim', !!codes);
      els.forEach((p, c) => p.classList.toggle('hl', !!codes && codes.has(c)));
    },
  };
}

// ---- sortable, paged table --------------------------------------------------------------
/**
 * cols: [{key, label, align:'r', render(row)->node|string, sort(row)->value}]
 */
export function table(cols, rows, { pageSize = 0, initialSort, rowClass, pin = false } = {}) {
  let sortKey = initialSort?.key, dir = initialSort?.dir || -1, page = 0;
  const wrap = h('div');
  const scroller = h('div', { class: 'tbl-wrap' });
  const tbl = h('table', { class: pin ? 'tbl pin' : 'tbl' });
  const thead = h('thead');
  const tbody = h('tbody');
  tbl.append(thead, tbody);
  scroller.append(tbl);
  wrap.append(scroller);
  const pager = pageSize ? h('div', { class: 'pager' }) : null;
  if (pager) wrap.append(pager);

  const hr = h('tr');
  cols.forEach((c) => {
    const th = h('th', { class: c.align === 'r' ? 'r' : '', scope: 'col', tabindex: c.sort ? 0 : null, text: c.label });
    if (c.sort) {
      const go = () => { if (sortKey === c.key) dir = -dir; else { sortKey = c.key; dir = c.defaultDir || -1; } page = 0; render(); };
      th.addEventListener('click', go);
      th.addEventListener('keydown', (e) => e.key === 'Enter' && go());
    }
    hr.append(th);
  });
  thead.append(hr);

  function render() {
    let data = rows;
    const col = cols.find((c) => c.key === sortKey);
    if (col && col.sort) data = [...rows].sort((a, b) => { const x = col.sort(a), y = col.sort(b); return (x < y ? -1 : x > y ? 1 : 0) * dir; });
    [...hr.children].forEach((th, i) => th.setAttribute('aria-sort', cols[i].key === sortKey ? (dir > 0 ? 'ascending' : 'descending') : 'none'));
    const n = data.length;
    if (pageSize) data = data.slice(page * pageSize, (page + 1) * pageSize);
    tbody.replaceChildren(
      ...data.map((r) => h('tr', { class: rowClass ? rowClass(r) : '' }, cols.map((c) => h('td', { class: c.align === 'r' ? 'r' : '' }, c.render ? c.render(r) : r[c.key])))),
    );
    if (!n) tbody.append(h('tr', null, h('td', { colspan: cols.length, class: 'empty', text: '沒有符合的資料' })));
    if (pager) {
      const pages = Math.max(1, Math.ceil(n / pageSize));
      pager.replaceChildren(
        h('span', { text: `共 ${fmt(n)} 筆 · 第 ${page + 1} / ${pages} 頁` }),
        h('span', { style: { display: 'flex', gap: '6px' } },
          h('button', { type: 'button', disabled: page === 0, onclick: () => { page--; render(); }, text: '上一頁' }),
          h('button', { type: 'button', disabled: page >= pages - 1, onclick: () => { page++; render(); }, text: '下一頁' })),
      );
    }
  }
  render();
  wrap.update = (newRows) => { rows = newRows; page = 0; render(); };
  return wrap;
}

// ---- misc ----------------------------------------------------------------------------
export const card = (title, sub, ...body) =>
  h('section', { class: 'card' }, (title || sub) ? h('div', { class: 'card-head' }, h('div', null, title ? h('h2', null, title) : null, sub ? h('p', { text: sub }) : null)) : null, ...body);

export const kpi = (label, value, sub, change) =>
  h('div', { class: 'kpi stat' }, h('span', { class: 'stat-label', text: label }), h('span', { class: 'num-row' }, h('span', { class: 'stat-value', text: value }), change || null), sub ? (typeof sub === 'string' ? h('span', { class: 'stat-sub', text: sub }) : h('span', { class: 'stat-sub' }, sub)) : null);

export function segButtons(options, value, onChange) {
  const wrap = h('div', { class: 'seg', role: 'group' });
  for (const o of options) {
    const b = h('button', { type: 'button', 'aria-pressed': String(o.value === value), text: o.label });
    b.addEventListener('click', () => {
      [...wrap.children].forEach((x) => x.setAttribute('aria-pressed', 'false'));
      b.setAttribute('aria-pressed', 'true');
      onChange(o.value);
    });
    wrap.append(b);
  }
  return wrap;
}

export function select(options, value, onChange, label) {
  const s = h('select', { class: 'select', 'aria-label': label });
  for (const o of options) s.append(h('option', { value: o.value, selected: o.value === value, text: o.label }));
  s.addEventListener('change', () => onChange(s.value));
  return s;
}

// ---- elected mark: the CEC ballot stamp (圈選章) ---------------------------------------
export function stamp(title = '當選') {
  const s = svgEl('svg', { viewBox: '0 0 100 100', class: 'stamp', role: 'img', 'aria-label': title });
  const t = svgEl('title');
  t.textContent = title;
  s.append(t,
    svgEl('circle', { cx: 50, cy: 50, r: 42.5, fill: 'none', stroke: 'currentColor', 'stroke-width': 8.5 }),
    svgEl('path', { d: 'M50 6v88M50 49 L18.5 80.5', fill: 'none', stroke: 'currentColor', 'stroke-width': 8.5, 'stroke-linecap': 'butt' }));
  return s;
}

/**
 * A candidate's name: stamp when elected, name in the party's text color,
 * optional party chip and status tags (婦女保障 / 連任 / 新人 …).
 */
export function nameTag(c, { party = true, prev = false, bold } = {}) {
  const tags = [];
  if (c.mark) tags.push(h('span', { class: 'tag', text: c.mark }));
  if (prev && c.elected && c.won22 != null) tags.push(h('span', { class: `tag ${c.won22 ? 'ret' : 'new'}`, text: c.won22 ? '連任' : '新科' }));
  return h('span', { class: `nm-tag${c.elected ? ' won' : ''}` },
    c.elected ? stamp() : h('span', { class: 'stamp-slot', 'aria-hidden': 'true' }),
    h('span', { class: 'nm', style: { color: partyText(c.party), fontWeight: bold ?? c.elected ? 700 : 500 }, text: c.name }),
    party ? h('span', { class: 'pty', text: partyShort(c.party) }) : null,
    ...tags);
}

/** Candidate list with bars (for single race detail) */
export function candList(cands, { max, prev = false } = {}) {
  const m = max ?? Math.max(...cands.map((c) => c.pct), 1);
  return h('div', { class: 'cand-list' },
    cands.map((c) =>
      h('div', { class: `cand${c.elected ? ' won' : ''}` },
        h('div', { class: 'no', text: c.no, title: '號次' }),
        h('div', null,
          h('div', { class: 'nm' }, nameTag(c, { prev })),
          h('div', { class: 'bar-line' }, h('div', { style: { width: `${(c.pct / m) * 100}%`, background: partyColor(c.party) } }))),
        h('div', { class: 'vv' }, h('b', { text: fmt(c.votes) }), h('small', { text: pct(c.pct, 2) })),
      ),
    ),
  );
}

/**
 * Head-to-head bars on a fixed 0-100% scale with a 50% majority tick (single-seat races).
 * The first `top` candidates get rows; the rest fold into an expandable <details>.
 */
export function raceBars(cands, { top = 2, prev = false, showVotes = true } = {}) {
  if (!cands.length) return h('p', { class: 'muted small', text: '無人登記' });
  const row = (c) => h('div', { class: 'rb-row' },
    h('div', { class: 'rb-head' },
      nameTag(c, { prev }),
      h('span', null, h('b', { class: 'rb-pct', text: pct(c.pct, 2) }), showVotes ? h('span', { class: 'rb-votes', text: fmt(c.votes) }) : null)),
    h('div', { class: 'rb-track', role: 'img', 'aria-label': `${c.name} ${pct(c.pct, 2)}` },
      h('div', { class: 'rb-bar', style: { width: `${Math.max(0, Math.min(100, c.pct))}%`, background: partyColor(c.party) } }),
      h('div', { class: 'rb-mid' })));
  const rest = cands.slice(top);
  return h('div', { class: 'race-bars' },
    cands.slice(0, top).map(row),
    rest.length ? moreRows(rest, row, showVotes) : null);
}

/** Collapsed: one summary row with the others' combined share. Expanded: their own rows, collapse button at the bottom. */
function moreRows(rest, row, showVotes) {
  const wrap = h('div', { class: 'rb-more' });
  const list = h('div', { class: 'rb-more-list', hidden: true }, rest.map(row));
  const head = h('button', { type: 'button', class: 'rb-more-head', 'aria-expanded': 'false' },
    h('span', { text: `其他 ${rest.length} 位候選人` }),
    h('span', null, h('b', { class: 'rb-pct', text: pct(rest.reduce((s, c) => s + c.pct, 0), 2) }), showVotes ? h('span', { class: 'rb-votes', text: fmt(rest.reduce((s, c) => s + c.votes, 0)) }) : null));
  const close = h('button', { type: 'button', class: 'toggle-table rb-more-close', hidden: true, text: `收合其他 ${rest.length} 位候選人` });
  const set = (open) => {
    head.hidden = open; list.hidden = !open; close.hidden = !open;
    head.setAttribute('aria-expanded', String(open));
    (open ? close : head).focus({ preventScroll: true });
  };
  head.addEventListener('click', () => set(true));
  close.addEventListener('click', () => {
    set(false);
    if (wrap.getBoundingClientRect().top < 0) wrap.scrollIntoView({ block: 'center' });
  });
  wrap.append(head, list, close);
  return wrap;
}

/** Compact list of elected people, e.g. a council constituency's winners */
export function winnerList(cands, { prev = false } = {}) {
  // rank = position by votes among ALL candidates (a 婦女保障 winner may rank below the seat count)
  const rankOf = (c) => 1 + cands.filter((x) => x.votes > c.votes).length;
  const row = (c) => h('li', null,
    h('span', { class: 'rank', text: rankOf(c), title: `得票第 ${rankOf(c)} 名` }),
    nameTag(c, { prev }),
    h('span', { class: 'votes num' }, h('span', { text: `${fmt(c.votes)} 票` }), h('small', { text: pct(c.pct, 2) })));
  const won = cands.filter((c) => c.elected), rest = cands.filter((c) => !c.elected);
  const wonList = h('ul', { class: 'win-list' }, won.map(row));
  if (!rest.length) return wonList;
  const restList = h('ul', { class: 'win-list rest', hidden: true }, rest.map(row));
  const label = `顯示其他 ${rest.length} 位候選人`;
  const btn = h('button', { class: 'toggle-table', type: 'button', 'aria-expanded': 'false', text: label });
  btn.addEventListener('click', () => {
    restList.hidden = !restList.hidden;
    btn.setAttribute('aria-expanded', String(!restList.hidden));
    btn.textContent = restList.hidden ? label : `收合其他 ${rest.length} 位候選人`;
  });
  return h('div', null, wonList, restList, h('div', { style: { marginTop: '12px' } }, btn));
}

// ---- comparison charts ----------------------------------------------------------------------
/** delta text with arrow, ink colored (never status-colored: a party gain isn't "good") */
export const delta = (n, { d = 0, unit = '' } = {}) =>
  h('span', { class: `delta ${n > 0 ? 'up' : n < 0 ? 'down' : 'flat'}`, text: signed(n, d).replace(/^([▲▼])/, '$1 ') + unit });

/** colored change number (up = red, down = green); paren wraps in full-width parentheses */
export const dnum = (n, { d = 0, unit = '', paren = false } = {}) => {
  const t = signed(n, d) + unit;
  return h('span', { class: `dnum ${n > 0 ? 'up' : n < 0 ? 'down' : 'flat'}`, text: paren ? `（${t}）` : t });
};

/**
 * 2022 vs 2026 per party: two bars per row (2022 = lighter, 2026 = full) + delta.
 * rows: [{party, a (2022), b (2026)}]
 */
export function pairBars(rows, { unit = '席', d = 0, fmtV = (v) => fmt(v) } = {}) {
  const max = Math.max(1, ...rows.flatMap((r) => [r.a, r.b]));
  const wrap = h('div', { class: 'pairbars' });
  for (const r of rows) {
    const tip = () => ({ title: partyShort(r.party), rows: [{ color: partyColor(r.party), label: '2022', value: `${fmtV(r.a)} ${unit}` }, { color: partyColor(r.party), label: '2026', value: `${fmtV(r.b)} ${unit}` }, { label: '變化', value: `${signed(r.b - r.a, d)} ${unit}` }] });
    const bars = h('div', { class: 'pb-bars', tabindex: 0 },
      h('div', { class: 'pb-row' }, h('span', { class: 'pb-yr', text: '2022' }), h('div', { class: 'pb-track' }, h('div', { class: 'pb-bar old', style: { width: `${(r.a / max) * 100}%`, background: partyColor(r.party) } })), h('span', { class: 'pb-v', text: fmtV(r.a) })),
      h('div', { class: 'pb-row' }, h('span', { class: 'pb-yr', text: '2026' }), h('div', { class: 'pb-track' }, h('div', { class: 'pb-bar', style: { width: `${(r.b / max) * 100}%`, background: partyColor(r.party) } })), h('span', { class: 'pb-v', text: fmtV(r.b) })));
    tipOn(bars, tip);
    wrap.append(h('div', { class: 'pb-item' }, h('div', { class: 'pb-lab' }, chip(r.party)), bars, h('div', { class: 'pb-d' }, delta(r.b - r.a, { d }))));
  }
  return wrap;
}

/**
 * Dumbbell: one row per item, hollow dot = 2022, filled dot = 2026, on a shared % axis.
 * rows: [{label, a, b, color, tip}]
 */
export function dumbbell(rows, { min = 0, max = 100, unit = '%' } = {}) {
  const sc = (v) => `${((v - min) / (max - min)) * 100}%`;
  const wrap = h('div', { class: 'dumbbell' });
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => min + f * (max - min));
  wrap.append(h('div'), h('div', { class: 'db-axis' }, ticks.map((t) => h('span', { style: { left: sc(t) }, text: `${Math.round(t)}${unit}` }))), h('div'));
  for (const r of rows) {
    const lo = Math.min(r.a, r.b), hi = Math.max(r.a, r.b);
    const track = h('div', { class: 'db-track', tabindex: 0 },
      ticks.map((t) => h('i', { class: 'db-grid', style: { left: sc(t) } })),
      h('div', { class: 'db-line', style: { left: sc(lo), width: `calc(${sc(hi)} - ${sc(lo)})`, background: r.color } }),
      h('div', { class: 'db-dot old', style: { left: sc(r.a), borderColor: r.color } }),
      h('div', { class: 'db-dot', style: { left: sc(r.b), background: r.color } }));
    if (r.tip) tipOn(track, r.tip);
    wrap.append(h('div', { class: 'db-lab' }, r.label), track, h('div', { class: 'db-v' }, delta(r.b - r.a, { d: 1 })));
  }
  return wrap;
}

/** legend for a 2022→2026 dumbbell */
export const dumbbellKey = () => h('div', { class: 'legend' },
  h('span', { class: 'chip' }, h('i', { class: 'db-key old' }), '2022'),
  h('span', { class: 'chip' }, h('i', { class: 'db-key' }), '2026'));

/** diverging (swing) fill: + = party color, − = --neg, |x| < 1 = neutral */
export function swingFill(v, color) {
  if (v == null) return null;
  const a = Math.abs(v);
  if (a < 1) return { color: 'var(--mid)' };
  const o = a < 3 ? 0.35 : a < 6 ? 0.62 : 1;
  return { color: v > 0 ? color : 'var(--neg)', tint: o };
}
export const swingLegend = (color, label) => h('div', { class: 'map-legend' },
  h('div', { class: 'ramp' }, h('span', { text: '流失' }),
    h('span', { class: 'sw' }, [1, 0.62, 0.35].map((o) => h('i', { style: { background: tint('var(--neg)', o) } })), h('i', { style: { background: 'var(--mid)' } }), [0.35, 0.62, 1].map((o) => h('i', { style: { background: tint(color, o) } }))),
    h('span', { text: '增加' })),
  h('div', { class: 'ramp' }, h('span', { text: `${label}得票率變化（百分點）：> 6 · 3–6 · 1–3 · ±1 內` })));

/** Light-to-deep step of a colour that reads the same in light and dark themes: k=1 is the full colour, lower k mixes toward a pale base. */
export const tint = (color, k) => (k >= 1 ? color : `color-mix(in srgb, ${color} ${Math.round(k * 100)}%, var(--tint-base))`);
