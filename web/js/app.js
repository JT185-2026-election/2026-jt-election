import {
  LEVELS, META, loadMeta, load, loadAll, loadGeo, annotateReturning, coverageOf, completeTowns,
  partyTotals, foldParties, isFlip, partySwitch, partyColor, partyShort, partyOrder, winner, winners, margin, groupBy, sumTurnout,
  townPartyVotes, shareIn, countyName, districtName, raceTitle, fmt, pct, compact, signed,
} from './data.js?v=20261129064939';
import {
  h, chip, legend, segBar, hbars, stackRows, drawMap, table, card, kpi, segButtons, select, candList, raceBars, seatBars,
  nameTag, winnerList, delta, pairBars, dumbbell, dumbbellKey, swingFill, swingLegend,
} from './ui.js?v=20261129064939';

import { renderReferendum } from './referendum.js?v=20261129064939';

const main = document.getElementById('main');
const show = (...nodes) => main.replaceChildren(...nodes.flat(Infinity).filter((n) => n != null && n !== false));
const levelName = Object.fromEntries(LEVELS.map((l) => [l.key, l.name]));

// ============================================================ year state
let YEAR = '2026';
try { YEAR = localStorage.getItem('year') || '2026'; } catch (e) { /* ignore */ }
if (!['2026', '2022', 'cmp'].includes(YEAR)) YEAR = '2026';
const PY = () => (YEAR === '2022' ? '2022' : '2026'); // primary data year
const CMP = () => YEAR === 'cmp';
const L = (level) => load(level, PY());
const L22 = (level) => load(level, '2022');

// ============================================================ helpers
const go = (hash) => { location.hash = hash; };
const link = (href, text) => h('a', { href, text });
const countyLink = (code) => link(`#/county/${code}`, countyName(code));
const partyLink = (p) => (p === '其他政黨' ? chip(p) : h('a', { href: `#/party/${encodeURIComponent(p)}`, style: { textDecoration: 'none' } }, chip(p)));
/** county page link; v = which election tab (defaults to 縣市長), town = 鄉鎮市區 filter */
const areaHref = (county, town, v, n) => {
  const q = [v ? `v=${v}` : '', town ? `t=${town}` : '', n ? `n=${n}` : ''].filter(Boolean).join('&');
  return `#/county/${county}${q ? `?${q}` : ''}`;
};
/** winner's lead in votes and percentage points: "173 票（0.05%）" */
const gapText = (r) => (r.cands[1] ? `${fmt(r.cands[0].votes - r.cands[1].votes)} 票（${margin(r).toFixed(2)}%）` : '同額競選');

function modeNote() {
  if (YEAR === '2022') return h('span', { class: 'mode-note', text: '檢視 2022（111年）結果' });
  if (CMP()) return h('span', { class: 'mode-note', text: '2022 → 2026 比較' });
  return null;
}
function pageHead(eyebrow, title, lede, right) {
  return h('div', { class: 'page-head' },
    h('div', null, h('p', { class: 'eyebrow', text: eyebrow }), h('h1', { text: title }), lede ? h('p', { class: 'lede', text: lede }) : null),
    h('div', { class: 'hub-sel' }, modeNote(), right || null));
}
const section = (title, sub, ...body) => h('section', { class: 'section' }, h('div', { class: 'section-head' }, h('h2', { text: title }), sub ? h('p', { text: sub }) : null), ...body);
/** card title "第N選舉區" followed by the districts it covers */
const distTitle = (label, r) => [label, h('span', { class: 'card-dist', text: distList(r) })];
/** district list for a constituency; long lists (indigenous seats) collapse to a count */
const distList = (r) => { const d = (r.districts || []).map((x) => x.name); return d.length > 6 ? `涵蓋 ${d.length} 個行政區` : d.join('、'); };
const gap = (px = 14) => h('div', { style: { height: `${px}px` } });

function seatParts(races, field = 'seats') {
  return foldParties(partyTotals(races)).map((t) => ({ party: t.party, value: t[field] })).filter((p) => p.value > 0);
}
const partiesIn = (parts) => parts.map((p) => p.party);
/** rows for pairBars: union of parties in 2022 and 2026 */
function pairRows(old, now, field = 'seats', share = false) {
  const a = foldParties(partyTotals(old)), b = foldParties(partyTotals(now));
  const ta = a.reduce((s, x) => s + x[field], 0), tb = b.reduce((s, x) => s + x[field], 0);
  const parties = [...new Set([...a, ...b].map((x) => x.party))].sort(partyOrder);
  const val = (arr, p, tot) => { const v = arr.find((x) => x.party === p)?.[field] || 0; return share ? (v / (tot || 1)) * 100 : v; };
  return parties.map((p) => ({ party: p, a: val(a, p, ta), b: val(b, p, tb) })).filter((r) => r.a || r.b);
}

const marginOpacity = (m) => (m < 5 ? 0.42 : m < 15 ? 0.7 : 1);
function marginLegend(parties) {
  return h('div', { class: 'map-legend' },
    ...parties.map((p) => h('div', { class: 'ramp' }, h('span', { text: partyShort(p) }), h('span', { class: 'sw' }, [0.42, 0.7, 1].map((o) => h('i', { style: { background: partyColor(p), opacity: o } }))))),
    h('div', { class: 'ramp' }, h('span', { text: '勝選差距：< 5 · 5–15 · > 15 個百分點' })));
}
function flipLegend(parties) {
  return h('div', { class: 'map-legend' },
    ...parties.map((p) => h('div', { class: 'ramp' }, h('span', { text: partyShort(p) }), h('span', { class: 'sw' }, h('i', { style: { background: partyColor(p), opacity: 0.22 } }), h('i', { style: { background: partyColor(p) } })))),
    h('div', { class: 'ramp' }, h('span', { text: '淡色＝同黨續任　實色＝政黨輪替（顏色為 2026 當選政黨）' })));
}

function candsByNo(r) {
  if (!r._byNo) r._byNo = [...r.cands].sort((a, b) => a.no - b.no);
  return r._byNo;
}
function districtLeader(race, d) {
  const byNo = candsByNo(race);
  const tot = d.votes.reduce((s, v) => s + v, 0);
  const ranked = d.votes.map((v, i) => ({ c: byNo[i], v })).filter((x) => x.c).sort((a, b) => b.v - a.v);
  return { ranked, tot, lead: ranked[0], margin: tot && ranked[1] ? ((ranked[0].v - ranked[1].v) / tot) * 100 : 100 };
}
const raceTip = (r, sub) => ({
  title: raceTitle(r), sub: sub ?? (r.contested ? `差距 ${margin(r).toFixed(1)} 個百分點` : '同額競選'),
  rows: r.cands.slice(0, Math.max(3, r.seats)).map((c) => ({ color: partyColor(c.party), label: `${c.elected ? '◉ ' : ''}${c.name}（${partyShort(c.party)}）`, value: pct(c.pct) })),
});

function setActiveNav(route) {
  document.querySelectorAll('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.route === route));
  // keep the current tab visible (centred) when the tab strip is wider than the screen
  const nav = document.getElementById('nav'), on = nav.querySelector('a.active');
  if (on) nav.scrollLeft += on.getBoundingClientRect().left - nav.getBoundingClientRect().left - (nav.clientWidth - on.offsetWidth) / 2;
}

/** edge fade + arrow buttons whenever there are more tabs off-screen */
function watchNavScroll() {
  const wrap = document.getElementById('navWrap'), nav = document.getElementById('nav');
  const [prev, next] = [wrap.querySelector('.nav-arrow.prev'), wrap.querySelector('.nav-arrow.next')];
  const apply = () => {
    const max = nav.scrollWidth - nav.clientWidth;
    const left = nav.scrollLeft > 4, right = nav.scrollLeft < max - 4;
    wrap.classList.toggle('more-left', left);
    wrap.classList.toggle('more-right', right);
    prev.hidden = !left;
    next.hidden = !right;
  };
  const step = (dir) => nav.scrollBy({ left: dir * nav.clientWidth * 0.65, behavior: 'smooth' });
  prev.addEventListener('click', () => step(-1));
  next.addEventListener('click', () => step(1));
  nav.addEventListener('scroll', apply, { passive: true });
  new ResizeObserver(apply).observe(nav);
  document.fonts?.ready.then(apply);
  apply();
}
function tableToggle(chartNode, tableNode, label = '資料表') {
  tableNode.hidden = true;
  const btn = h('button', { class: 'toggle-table', type: 'button', text: `顯示${label}` });
  btn.addEventListener('click', () => {
    tableNode.hidden = !tableNode.hidden;
    btn.textContent = tableNode.hidden ? `顯示${label}` : `隱藏${label}`;
  });
  return h('div', null, chartNode, h('div', { style: { marginTop: '12px' } }, btn), tableNode);
}

/** Honest coverage notice for partially loaded 2026 levels */
function coverage(levels, { compare = false } = {}) {
  if (PY() !== '2026') return null;
  const gaps = levels.map((k) => ({ k, ...coverageOf(k) })).filter((x) => !x.complete);
  if (!gaps.length) return null;
  return h('div', { class: 'callout warn', role: 'note' },
    h('b', { text: '2026 資料尚未完整　' }),
    gaps.map((x) => `${levelName[x.k]} ${fmt(x.got)} / ${fmt(x.exp)} 選區（${pct(Math.floor((x.got / x.exp) * 1000) / 10, 1)}）`).join('、'),
    compare ? '。比較時只納入兩年資料都完整的鄉鎮市區，避免失真。' : '。中選會網站限制大量讀取，其餘選區將陸續補齊；統計僅涵蓋已取得的選區。');
}

/** 2026 & 2022 races restricted to towns fully loaded in 2026 */
async function compareSets(level) {
  const [now, old] = await Promise.all([load(level, '2026'), load(level, '2022')]);
  const towns = completeTowns(level, now);
  if (!towns) return { now, old, towns: null };
  const f = (r) => towns.has(r.county + r.code);
  return { now: now.filter(f), old: old.filter(f), towns };
}

/** big seat numbers (with change vs 2022 beside them) + this year's bar + a thin 2022 bar */
function seatSummary(parts, parts22, { compactNums = false } = {}) {
  const list = compactNums ? [...parts].sort((a, b) => b.value - a.value) : parts;
  return h('div', null,
    h('div', { class: `bignums${compactNums ? ' sm' : ''}` }, list.map((p) => h('div', { class: 'stat' },
      h('span', { class: 'num-row' }, h('span', { class: 'hero-num', text: fmt(p.value) }), parts22 ? delta(p.value - (parts22.find((x) => x.party === p.party)?.value || 0)) : null),
      chip(p.party, null, !compactNums)))),
    segBar(parts),
    parts22 ? h('div', { class: 'prev-bar' }, h('span', { class: 'small muted', text: '2022' }), segBar(parts22, { thin: true })) : null);
}

/** 縣市長 at a glance: seats, turnout, total votes per party */
function mayorSummary(mayor, m22) {
  const t = sumTurnout(mayor), t22 = m22 ? sumTurnout(m22) : null;
  const votes = foldParties(partyTotals(mayor)).map((x) => ({ party: x.party, value: x.votes })).filter((p) => p.value);
  const total = votes.reduce((a, p) => a + p.value, 0);
  return h('div', null,
    seatSummary(seatParts(mayor), m22 ? seatParts(m22) : null),
    h('div', { class: 'kpis', style: { marginTop: '20px' } },
      kpi('縣市長投票率', pct(t.turnout, 2), t22 ? `2022：${pct(t22.turnout, 2)}` : `${compact(t.ballots)} / ${compact(t.electors)} 選舉人`, t22 ? delta(t.turnout - t22.turnout, { d: 2 }) : null)),
    h('div', { style: { marginTop: '22px' } },
      h('div', { class: 'stat-label', style: { marginBottom: '6px' }, text: `縣市長各黨總得票（${compact(total)} 票）` }),
      segBar(votes, { unit: '票', showPct: true }),
      h('div', { style: { marginTop: '10px' } }, legend(partiesIn(votes)))));
}

/** closest / widest mayor races as a list; the winner's party colour sits beside the name */
const marginList = (races, prefix = '') => h('ul', { class: 'margin-list' }, races.map((r) => h('li', null,
  h('a', { class: 'ml-area', href: areaHref(r.county), text: r.name }),
  h('span', { class: 'ml-name' }, h('i', { style: { background: partyColor(winner(r).party) }, title: partyShort(winner(r).party), role: 'img', 'aria-label': partyShort(winner(r).party) }), winner(r).name),
  h('span', { class: 'ml-val num', text: `${prefix}${gapText(r)}` }))));

const PAGE = 30;
/** village chiefs as head-to-head cards. Returns {node, set(rows)}; where = which area prefix to show */
function villageCards({ where = 'name', prev = false } = {}) {
  const title = (r) => (where === 'county' ? `${r.countyName}${r.dname} ${r.name}` : where === 'town' ? `${r.dname} ${r.name}` : r.name);
  const tie = (r) => !winners(r).length && r.cands.some((c) => c.mark === '同票抽籤');
  const area = (a, b) => a.county.localeCompare(b.county) || a.code.localeCompare(b.code) || a.v.localeCompare(b.v);
  const sorts = {
    area,
    gapAsc: (a, b) => (b.cands.length > 1) - (a.cands.length > 1) || margin(a) - margin(b) || area(a, b),
    gapDesc: (a, b) => (b.cands.length > 1) - (a.cands.length > 1) || margin(b) - margin(a) || area(a, b),
    turnout: (a, b) => (b.turnout?.turnout || 0) - (a.turnout?.turnout || 0) || area(a, b),
  };
  let rows = [], sort = 'area', shown = PAGE;
  const grid = h('div', { class: 'races' });
  const count = h('span', { class: 'small muted' });
  const more = h('button', { class: 'more-btn', type: 'button' });
  const makeCard = (r) => {
    const tag = !r.cands.length ? '無人登記' : tie(r) ? '同票待抽籤' : r.cands.length > 1 ? `差距 ${gapText(r)}` : '同額競選';
    return h('div', { class: 'race' },
      h('div', { class: 'race-top' }, h('h3', null, h('a', { href: areaHref(r.county, r.code, 'village', r.v), text: title(r) })), h('span', { class: `tag${tie(r) ? ' new' : ''}`, text: tag })),
      raceBars(r.cands, { prev }),
      h('div', { class: 'race-meta' }, h('span', { text: `投票率 ${pct(r.turnout?.turnout, 1)}` })));
  };
  const draw = () => {
    const sorted = [...rows].sort(sorts[sort]);
    grid.replaceChildren(...sorted.slice(0, shown).map(makeCard));
    if (!sorted.length) grid.append(h('p', { class: 'empty', text: '沒有符合的村里' }));
    count.textContent = `共 ${fmt(sorted.length)} 個村里`;
    more.hidden = sorted.length <= shown;
    more.textContent = `顯示更多（還有 ${fmt(sorted.length - shown)} 個）`;
  };
  more.addEventListener('click', () => { shown += PAGE; draw(); });
  const sorter = select([{ value: 'area', label: '依地區' }, { value: 'gapAsc', label: '差距小→大' }, { value: 'gapDesc', label: '差距大→小' }, { value: 'turnout', label: '投票率高→低' }], 'area', (v) => { sort = v; shown = PAGE; draw(); }, '村里排序方式');
  return {
    node: h('div', null, h('div', { class: 'filters' }, sorter, count), grid, more),
    set(next) { rows = next; shown = PAGE; draw(); },
  };
}

const raceCols = () => [
  { key: 'name', label: '候選人', render: (x) => nameTag(x.c, { prev: PY() === '2026' }), sort: (x) => x.c.name },
  { key: 'votes', label: '得票數', align: 'r', render: (x) => fmt(x.c.votes), sort: (x) => x.c.votes },
  { key: 'pct', label: '得票率', align: 'r', render: (x) => pct(x.c.pct, 2), sort: (x) => x.c.pct },
];

// ============================================================ views
const views = {};

// ------------------------------------------------------------ 總覽
views[''] = async () => {
  const y = PY();
  const data = await loadAll(y);
  const all = Object.fromEntries(LEVELS.map((l, i) => [l.key, data[i]]));
  const m22 = y === '2026' ? await L22('mayor') : null;
  const c22 = y === '2026' ? await L22('council') : null;
  const geo = await loadGeo();
  const { mayor, council } = all;
  const mParts = seatParts(mayor);
  const close = [...mayor].sort((a, b) => margin(a) - margin(b)).slice(0, 5);
  const prevBy = m22 ? Object.fromEntries(m22.map((r) => [r.county, r])) : {};
  const flips = m22 ? mayor.filter((r) => isFlip(prevBy[r.county], r)) : [];
  const switches = m22 ? mayor.filter((r) => partySwitch(prevBy[r.county], r)) : [];

  // ---- hero
  const hero = card(null, null,
    h('p', { class: 'eyebrow', text: `${y} 直轄市長・縣市長` }),
    mayorSummary(mayor, m22),
    h('div', { style: { marginTop: '22px' } },
      h('div', { class: 'stat-label', style: { marginBottom: '4px' }, text: '差距最小的縣市長選戰' }),
      marginList(close, '勝 ')),
  );

  // ---- map
  const byCounty = Object.fromEntries(mayor.map((r) => [r.county, r]));
  const mapBox = h('div');
  drawMap(mapBox, geo, {
    label: CMP() ? '縣市長政黨輪替地圖' : '縣市長當選政黨地圖', level: 'county',
    fill: (code) => {
      const r = byCounty[code];
      if (!r) return null;
      if (CMP()) { const p = prevBy[code]; return { color: partyColor(winner(r).party), opacity: isFlip(p, r) ? 1 : 0.22 }; }
      return { color: partyColor(winner(r).party), opacity: marginOpacity(margin(r)) };
    },
    tip: (code) => {
      const r = byCounty[code], p = prevBy[code];
      const t = raceTip(r);
      if (p && CMP()) t.rows.push({ label: `2022：${winner(p).name}（${partyShort(winner(p).party)}）`, value: pct(winner(p).pct) });
      return t;
    },
    onClick: (code) => go(areaHref(code, '', 'mayor')),
  });
  const mapCard = CMP()
    ? card('政黨輪替地圖', `${flips.length} 個縣市由不同政黨當選`, mapBox, flipLegend(partiesIn(mParts)))
    : card(`${y} 縣市長當選地圖`, null, mapBox, marginLegend(partiesIn(mParts)));

  // ---- highlights, as blocks of numbers rather than sentences
  const tiles = [];
  if (m22) {
    const flipTile = (r) => {
      const a = winner(prevBy[r.county]).party, b = winner(r).party, tip = `${r.name}：${partyShort(a)}→${partyShort(b)}`;
      return h('a', { class: 'flip-tile', href: areaHref(r.county), title: tip, 'aria-label': tip },
        h('span', { class: 'flip' }, h('i', { style: { background: partyColor(a) } }), h('span', { class: 'ar', text: '→' }), h('i', { style: { background: partyColor(b) } })), h('span', { text: r.name }));
    };
    tiles.push(card('政黨輪替', null,
      h('div', { class: 'num-row', style: { marginBottom: '12px' } }, h('span', { class: 'hero-num', text: flips.length }), h('span', { class: 'ink2', text: '個縣市' })),
      h('div', { class: 'flip-grid' }, flips.map(flipTile)),
      h('div', { style: { marginTop: '12px' } }, legend([...new Set(flips.flatMap((r) => [winner(prevBy[r.county]).party, winner(r).party]))].sort(partyOrder))),
      switches.length ? h('div', { class: 'switch-list' }, h('h3', { text: '同一人續任、黨籍變更' }),
        switches.map((r) => h('a', { class: 'switch-row', href: areaHref(r.county) },
          h('span', null, h('b', { text: winner(r).name }), h('span', { class: 'muted small', text: `　${r.name}` })),
          h('span', { class: 'switch-parties' }, chip(winner(prevBy[r.county]).party), h('span', { class: 'muted', text: '→' }), chip(winner(r).party))))) : null));
  }
  const side = [];
  side.push(card('議員席次', null, seatSummary(seatParts(council), c22 ? seatParts(c22) : null, { compactNums: true })));
  const tRank = [...mayor].sort((a, b) => b.turnout.turnout - a.turnout.turnout);
  const turnoutTile = (label, r) => {
    const old = prevBy[r.county]?.turnout?.turnout;
    return kpi(`${label}：${r.name}`, pct(r.turnout.turnout), old != null ? `2022：${pct(old)}` : null, old != null ? delta(r.turnout.turnout - old, { d: 1 }) : null);
  };
  side.push(card('各縣市投票率', null, h('div', { class: 'kpis two' }, turnoutTile('最高', tRank[0]), turnoutTile('最低', tRank.at(-1)))));
  tiles.push(h('div', { class: 'grid', style: { alignContent: 'start' } }, side));

  // ---- levels
  const sets = CMP() ? await Promise.all(LEVELS.map((l) => compareSets(l.key))) : null;
  const levelBlocks = LEVELS.map((l, i) => {
    const races = sets ? sets[i].now : all[l.key], old = sets ? sets[i].old : null;
    const parts = seatParts(races), seats = parts.reduce((s, p) => s + p.value, 0);
    return h('div', null,
      h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: '6px', gap: '8px' } },
        h('a', { href: `#/${l.key}`, style: { textDecoration: 'none' } }, h('h3', { text: l.full })),
        h('span', { class: 'small muted num', text: `${fmt(seats)} 席 · ${fmt(races.reduce((s, r) => s + r.cands.length, 0))} 人參選${sets && sets[i].towns ? '（可比較範圍）' : ''}` })),
      segBar(parts),
      old ? h('div', { style: { marginTop: '6px', display: 'grid', gridTemplateColumns: '40px 1fr', gap: '8px', alignItems: 'center' } }, h('span', { class: 'small muted', text: '2022' }), segBar(seatParts(old), { thin: true })) : null);
  });
  const allParties = [...new Set(data.flatMap((rs) => partiesIn(seatParts(rs))))].sort(partyOrder);

  // ---- party × level matrix
  const tot = {};
  const addTo = (races, lv, suffix) => {
    for (const t of partyTotals(races)) {
      const x = (tot[t.party] = tot[t.party] || { party: t.party, total: 0, cands: 0, total22: 0 });
      x[lv + suffix] = t.seats;
      if (suffix) x.total22 += t.seats; else { x.total += t.seats; x.cands += t.cands; }
    }
  };
  LEVELS.forEach((l, i) => addTo(sets ? sets[i].now : all[l.key], l.key, ''));
  if (sets) LEVELS.forEach((l, i) => addTo(sets[i].old, l.key, '22'));
  const prow = Object.values(tot).filter((r) => r.total > 0 || r.total22 > 0).sort((a, b) => b.total - a.total);
  const cell = (r, k) => (sets ? h('span', null, fmt(r[k] || 0), ' ', delta((r[k] || 0) - (r[`${k}22`] || 0))) : r[k] ? fmt(r[k]) : '–');
  const matrix = table([
    { key: 'party', label: '政黨', render: (r) => partyLink(r.party), sort: (r) => r.party, defaultDir: 1 },
    ...LEVELS.map((l) => ({ key: l.key, label: l.name, align: 'r', sort: (r) => r[l.key] || 0, render: (r) => cell(r, l.key) })),
    { key: 'total', label: '合計', align: 'r', sort: (r) => r.total, render: (r) => h('b', null, fmt(r.total), sets ? h('span', null, ' ', delta(r.total - r.total22)) : null) },
    { key: 'rate', label: '當選率', align: 'r', sort: (r) => r.total / (r.cands || 1), render: (r) => (r.cands ? pct((r.total / r.cands) * 100) : '–') },
  ], prow, { initialSort: { key: 'total', dir: -1 }, pin: true });

  show(
    pageHead(y === '2022' ? '111年地方公職人員選舉 · 2022.11.26' : '115年地方公職人員選舉 · 2026.11.28', '開票結果總覽'),
    coverage(LEVELS.map((l) => l.key), { compare: CMP() }),
    section('重點摘要', y === '2026' ? '含與 2022 年的比較' : null, h('div', { class: tiles.length > 1 ? 'grid g-2' : 'grid' }, tiles)),
    h('div', { class: 'grid g-5-7 section' }, hero, mapCard),
    section('各層級當選席次', CMP() ? '粗條：2026，細條：2022' : null, card(null, null, legend(allParties), gap(), h('div', { class: 'grid', style: { gap: '20px' } }, levelBlocks))),
    section('政黨 × 選舉層級', CMP() ? '數字為 2026 席次，箭頭為與 2022 相比的增減' : null, h('div', { class: 'card flush' }, matrix)),
  );
};

// ------------------------------------------------------------ 縣市長
views.mayor = async () => {
  const y = PY();
  const mayor = await L('mayor');
  const m22 = y === '2026' ? await L22('mayor') : null;
  const prevBy = m22 ? Object.fromEntries(m22.map((r) => [r.county, r])) : {};
  const geo = await loadGeo();
  const parts = seatParts(mayor);
  const byCounty = Object.fromEntries(mayor.map((r) => [r.county, r]));
  const mapBox = h('div');
  drawMap(mapBox, geo, {
    label: '縣市長當選政黨地圖', level: 'county',
    fill: (code) => {
      const r = byCounty[code];
      if (!r) return null;
      if (CMP()) { const p = prevBy[code]; return { color: partyColor(winner(r).party), opacity: isFlip(p, r) ? 1 : 0.22 }; }
      return { color: partyColor(winner(r).party), opacity: marginOpacity(margin(r)) };
    },
    tip: (code) => { const r = byCounty[code]; const t = raceTip(r, `投票率 ${pct(r.turnout?.turnout, 2)}`); const p = prevBy[code]; if (p && CMP()) t.rows.push({ label: `2022：${winner(p).name}（${partyShort(winner(p).party)}）`, value: pct(winner(p).pct) }); return t; },
    onClick: (code) => go(areaHref(code, '', 'mayor')),
  });

  const ranked = [...mayor].sort((a, b) => margin(b) - margin(a));

  let cmpBlock = null;
  if (CMP()) {
    const box = h('div');
    const draw = (p) => {
      const sh = (rr) => rr.cands.filter((c) => c.party === p).reduce((s, c) => s + c.pct, 0);
      const rows = mayor.map((r) => ({ r, a: prevBy[r.county] ? sh(prevBy[r.county]) : 0, b: sh(r) }))
        .filter((x) => x.a || x.b).sort((x, z) => (z.b - z.a) - (x.b - x.a));
      box.replaceChildren(rows.length ? dumbbell(rows.map(({ r, a, b }) => ({
        label: h('a', { href: areaHref(r.county), text: r.name }), a, b, color: partyColor(p),
        tip: () => ({ title: r.name, rows: [{ color: partyColor(p), label: `2022 ${partyShort(p)}`, value: pct(a) }, { color: partyColor(p), label: `2026 ${partyShort(p)}`, value: pct(b) }, { label: '變化', value: `${signed(b - a, 1)} 個百分點` }] }),
      }))) : h('p', { class: 'empty', text: '此政黨兩年皆未參選縣市長' }));
    };
    draw('中國國民黨');
    cmpBlock = h('div', { class: 'grid g-2 section' },
      card('各縣市得票率變化', '空心＝2022、實心＝2026；依增幅排序（0 表示該年未提名）', h('div', { style: { marginBottom: '10px', display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'center' } }, segButtons(['中國國民黨', '民主進步黨', '台灣民眾黨'].map((p) => ({ value: p, label: partyShort(p) })), '中國國民黨', draw), dumbbellKey()), box),
      h('div', { class: 'grid' },
        card('縣市長席次', '2022 → 2026', pairBars(pairRows(m22, mayor))),
        card('各黨總得票率', '22 縣市合計', pairBars(pairRows(m22, mayor, 'votes', true), { unit: '%', d: 1, fmtV: (v) => v.toFixed(1) })),
        card('投票率', '空心＝2022、實心＝2026', dumbbell(mayor.map((r) => ({ label: r.name, a: prevBy[r.county]?.turnout?.turnout || 0, b: r.turnout.turnout, color: 'var(--seq-4)' })).sort((a, b) => b.b - a.b), { min: 30, max: 80 }))));
  }

  const makeCard = (r) => {
    const old = CMP() ? prevBy[r.county] : null;
    const flipped = isFlip(old, r);
    return h('div', { class: 'race' },
      h('div', { class: 'race-top' }, h('h3', null, h('a', { href: areaHref(r.county), text: r.name })), h('span', { style: { display: 'flex', gap: '4px' } }, flipped ? h('span', { class: 'tag new', text: '政黨輪替' }) : null, h('span', { class: 'tag', text: `差距 ${gapText(r)}` }))),
      raceBars(r.cands, { prev: y === '2026' }),
      h('div', { class: 'race-meta' },
        h('span', { text: old ? `2022 ${winner(old).name}（${partyShort(winner(old).party)}）` : `投票率 ${pct(r.turnout.turnout, 1)}` }),
        h('a', { href: areaHref(r.county), text: '看詳情 →' })));
  };
  const mSorts = {
    name: (a, b) => META.counties.findIndex((c) => c.code === a.county) - META.counties.findIndex((c) => c.code === b.county),
    marginAsc: (a, b) => margin(a) - margin(b),
    marginDesc: (a, b) => margin(b) - margin(a),
    turnout: (a, b) => (b.turnout?.turnout || 0) - (a.turnout?.turnout || 0),
  };
  const mState = { county: '', sort: 'name' };
  const cards = h('div', { class: 'races' });
  const mCount = h('span', { class: 'small muted' });
  const renderCards = () => {
    const rows = mayor.filter((r) => !mState.county || r.county === mState.county).sort(mSorts[mState.sort]);
    cards.replaceChildren(...rows.map(makeCard));
    mCount.textContent = `顯示 ${rows.length} / ${mayor.length} 縣市`;
  };
  renderCards();
  const mFilters = h('div', { class: 'filters sticky' },
    h('label', { text: '縣市' }),
    select([{ value: '', label: '全部縣市' }, ...META.counties.map((c) => ({ value: c.code, label: c.name }))], '', (v) => { mState.county = v; renderCards(); }, '篩選縣市'),
    h('label', { text: '排序' }),
    select([{ value: 'name', label: '依縣市' }, { value: 'marginAsc', label: '差距小→大' }, { value: 'marginDesc', label: '差距大→小' }, { value: 'turnout', label: '投票率高→低' }], 'name', (v) => { mState.sort = v; renderCards(); }, '排序方式'),
    mCount);

  const candTable = table([
    { key: 'county', label: '縣市', render: (x) => countyLink(x.r.county), sort: (x) => x.r.county },
    { key: 'no', label: '號次', align: 'r', render: (x) => x.c.no, sort: (x) => x.c.no },
    ...raceCols(),
  ], mayor.flatMap((r) => r.cands.map((c) => ({ r, c }))), { pageSize: 25, initialSort: { key: 'votes', dir: -1 } });

  show(
    pageHead(`${y} 直轄市長・縣市長`, '22 縣市首長選舉'),
    h('div', { class: 'grid g-7-5' },
      CMP() ? card('政黨輪替地圖', null, mapBox, flipLegend(partiesIn(parts))) : card('當選政黨地圖', null, mapBox, marginLegend(partiesIn(parts))),
      h('div', { class: 'grid' },
        card('席次與總得票', null, mayorSummary(mayor, m22)),
        card('勝選差距排行', '當選人領先次高票的票數與得票率差', marginList(ranked)))),
    cmpBlock,
    section('各縣市結果', null, mFilters, cards),
    section('全部候選人', null, h('div', { class: 'card flush' }, candTable)),
  );
};

// ------------------------------------------------------------ 議員
views.council = async (params) => {
  const y = PY();
  const council = await L('council');
  if (y === '2026') await annotateReturning('council');
  const c22 = y === '2026' ? await L22('council') : null;
  const geo = await loadGeo();
  const sel = params.get('c') || '';
  const town = params.get('t') || '';
  const races = sel ? council.filter((r) => r.county === sel) : council;
  const races22 = c22 ? (sel ? c22.filter((r) => r.county === sel) : c22) : null;
  const totals = foldParties(partyTotals(races));
  const parts = totals.map((t) => ({ party: t.party, value: t.seats })).filter((p) => p.value);
  const seats = parts.reduce((s, p) => s + p.value, 0);
  const cands = races.reduce((s, r) => s + r.cands.length, 0);
  const allVotes = totals.reduce((s, t) => s + t.votes, 0);
  const won = races.flatMap(winners);
  const returning = y === '2026' ? won.filter((c) => c.won22).length : null;
  const tn = sumTurnout(races), tn22 = races22 ? sumTurnout(races22) : null;

  const filters = h('div', { class: 'filters sticky' },
    h('label', { text: '縣市' }),
    select([{ value: '', label: '全國' }, ...META.counties.map((c) => ({ value: c.code, label: c.name }))], sel, (v) => go(v ? `#/council?c=${v}` : '#/council'), '選擇縣市'),
    sel ? h('label', { text: '行政區' }) : null,
    sel ? select([{ value: '', label: '全部行政區' }, ...Object.entries(META.districts[sel] || {}).sort().map(([k, v]) => ({ value: k, label: v }))], town, (v) => go(`#/council?c=${sel}${v ? `&t=${v}` : ''}`), '選擇行政區') : null);

  const vs = h('div', { class: 'grid', style: { gap: '12px' } },
    ...totals.filter((t) => t.cands > 0 && (t.seats > 0 || t.votes / allVotes > 0.005)).map((t) => {
      const vsh = (t.votes / allVotes) * 100, ssh = (t.seats / seats) * 100;
      return h('div', null,
        h('div', { style: { display: 'flex', justifyContent: 'space-between', marginBottom: '4px', gap: '8px' } }, partyLink(t.party), h('span', { class: 'small muted num', text: `${t.seats} 席 / ${t.cands} 人參選 · 當選率 ${pct((t.seats / t.cands) * 100, 0)}` })),
        hbars([
          { label: h('span', { class: 'small muted', text: '得票率' }), value: vsh, color: partyColor(t.party), valueText: pct(vsh) },
          { label: h('span', { class: 'small muted', text: '席次率' }), value: ssh, color: partyColor(t.party), valueText: pct(ssh) },
        ], { max: 60 }));
    }));

  // map: party vote share per town (swing in compare mode)
  const tv = townPartyVotes(council);
  const tv22 = c22 ? townPartyVotes(c22) : null;
  const mapBox = h('div');
  const drawShare = (p) => drawMap(mapBox, geo, {
    label: `${partyShort(p)}議員得票率地圖`, county: sel || null, selected: sel && town ? sel + town : null,
    fill: (code) => {
      if (CMP()) { const a = shareIn(tv22.get(code), p), b = shareIn(tv.get(code), p); return a == null || b == null ? null : swingFill(b - a, partyColor(p)); }
      const s = shareIn(tv.get(code), p); return s == null ? null : { color: partyColor(p), opacity: Math.max(0.06, Math.min(1, s / 60)) };
    },
    tip: (code, pr) => {
      const m = tv.get(code), nm = `${countyName(code.slice(0, 5))}${pr.TOWNNAME}`;
      if (!m) return { title: nm, sub: '無資料' };
      const tot = [...m.values()].reduce((s, v) => s + v, 0);
      const rows = [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([pp, v]) => {
        const old = tv22 ? shareIn(tv22.get(code), pp) : null;
        return { color: partyColor(pp), label: partyShort(pp), value: `${pct((v / tot) * 100)}${old != null ? `（${signed((v / tot) * 100 - old, 1)}）` : ''}` };
      });
      return { title: nm, sub: `議員各黨得票率${tv22 ? '（括號：與 2022 相比）' : ''}`, rows };
    },
    onClick: (code) => go(areaHref(code.slice(0, 5), code.slice(5), 'council')),
  });
  const mapParty = params.get('p') || '中國國民黨';
  drawShare(mapParty);
  const mapPicker = segButtons(['中國國民黨', '民主進步黨', '台灣民眾黨', '無黨籍'].map((p) => ({ value: p, label: partyShort(p) })), mapParty, drawShare);
  const shareLegend = CMP() ? swingLegend('var(--ink-2)', '所選政黨') : h('div', { class: 'map-legend' }, h('div', { class: 'ramp' }, h('span', { text: '0%' }), h('span', { class: 'sw' }, [0.1, 0.25, 0.4, 0.55, 0.7, 0.85, 1].map((o) => h('i', { style: { background: 'var(--ink-2)', opacity: o } }))), h('span', { text: '≥ 60% 得票率（顏色依所選政黨）' })));

  const byC = groupBy(council, (r) => r.county);
  const byC22 = c22 ? groupBy(c22, (r) => r.county) : null;
  const compRows = META.counties.map((c) => {
    const p = seatParts(byC.get(c.code) || []);
    return { label: h('a', { href: `#/council?c=${c.code}`, text: c.name }), total: p.reduce((s, x) => s + x.value, 0), parts: p };
  });
  const P4 = ['中國國民黨', '民主進步黨', '台灣民眾黨', '無黨籍'];
  const changeTable = CMP() ? table([
    { key: 'c', label: '縣市', render: (x) => link(`#/council?c=${x.c}`, countyName(x.c)) },
    ...P4.map((p) => ({ key: p, label: partyShort(p), align: 'r', sort: (x) => x.d[p], render: (x) => h('span', null, fmt(x.b[p]), ' ', delta(x.d[p])) })),
    { key: 'tot', label: '總席次', align: 'r', sort: (x) => x.tot, render: (x) => `${x.tot22} → ${x.tot}` },
  ], META.counties.map((c) => {
    const tb = partyTotals(byC.get(c.code) || []), ta = partyTotals(byC22.get(c.code) || []);
    const b = {}, d = {};
    for (const p of P4) { b[p] = tb.find((x) => x.party === p)?.seats || 0; d[p] = b[p] - (ta.find((x) => x.party === p)?.seats || 0); }
    return { c: c.code, b, d, tot: tb.reduce((s, x) => s + x.seats, 0), tot22: ta.reduce((s, x) => s + x.seats, 0) };
  }), { initialSort: { key: '中國國民黨', dir: -1 }, pin: true }) : null;

  const top = races.flatMap((r) => r.cands.map((c) => ({ c, r }))).sort((a, b) => b.c.votes - a.c.votes).slice(0, 15);
  const topChart = hbars(top.map(({ c, r }) => ({
    label: h('span', { style: { display: 'inline-flex', gap: '6px', alignItems: 'baseline' } }, nameTag(c, { party: false }), h('span', { class: 'muted small', text: `${countyName(r.county)}${r.label.replace('選舉區', '區')}` })),
    value: c.votes, color: partyColor(c.party),
    tip: () => ({ title: c.name, sub: `${countyName(r.county)} ${r.label}`, rows: [{ color: partyColor(c.party), label: partyShort(c.party), value: `${fmt(c.votes)} 票` }, { label: '得票率', value: pct(c.pct, 2) }] }),
  })));

  let detail = null;
  if (sel) {
    const covers = (r) => !!town && (r.districts || []).some((d) => d.code === town);
    const ordered = [...races].sort((a, b) => (covers(b) - covers(a)) || ((a.kind !== 'general') - (b.kind !== 'general')) || a.y.localeCompare(b.y));
    const cardOf = new Map(ordered.map((r) => {
      const c = card(distTitle(r.label, r), `應選 ${r.seats} 席${r.women ? `（婦女保障 ${r.women}）` : ''} · ${r.cands.length} 人參選`,
        segBar(seatParts([r])), gap(12),
        winnerList(r.cands, { prev: y === '2026' }), gap(10),
        tableToggle(h('span'), table(raceCols(), r.cands.map((cc) => ({ c: cc, r }))), '全部候選人'));
      c.classList.add('anchor-target');
      if (covers(r)) c.classList.add('hl');
      return [r, c];
    }));
    const dGrid = h('div', { class: 'grid g-2' });
    const dCount = h('span', { class: 'small muted' });
    const renderDetail = (v) => {
      const rows = ordered.filter((r) => !v || r.label === v);
      dGrid.replaceChildren(...rows.map((r) => cardOf.get(r)));
      dCount.textContent = `顯示 ${rows.length} / ${ordered.length} 選舉區`;
    };
    renderDetail('');
    filters.append(
      h('label', { text: '選舉區' }),
      select([{ value: '', label: '所有選舉區' }, ...[...new Set(ordered.map((r) => r.label))].map((l) => ({ value: l, label: l }))], '', (v) => {
        renderDetail(v);
        detail.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, '篩選選舉區'));
    detail = section(`${countyName(sel)} 各選舉區當選名單`, town ? `已選 ${districtName(sel, town)}` : null,
      dCount,
      dGrid);
    detail.classList.add('anchor-target');
  }

  show(
    pageHead(`${y} 直轄市議員・縣市議員`, sel ? `${countyName(sel)} 議員選舉` : '議員選舉'),
    coverage(['council']),
    filters,
    h('div', { class: 'kpis' },
      kpi('當選席次', fmt(seats), races22 ? `2022：${fmt(races22.reduce((s, r) => s + winners(r).length, 0))} 席` : `${races.length} 個選舉區`),
      kpi('參選人數', fmt(cands), `平均 ${(cands / seats).toFixed(2)} 人爭取 1 席`),
      kpi('投票率', pct(tn.turnout, 2), tn22 ? `2022：${pct(tn22.turnout, 2)}` : null, tn22 ? delta(tn.turnout - tn22.turnout, { d: 2 }) : null),
      returning != null ? kpi('連任比例', pct((returning / seats) * 100), `${returning} 位續任、${seats - returning} 位新科`) : kpi('有效票合計', compact(allVotes), null)),
    h('div', { class: 'grid g-5-7 section' },
      CMP() ? card('席次 2022 → 2026', null, pairBars(pairRows(races22, races))) : card('席次分布', null, seatBars(parts)),
      CMP() ? card('得票率 2022 → 2026', null, pairBars(pairRows(races22, races, 'votes', true), { unit: '%', d: 1, fmtV: (v) => v.toFixed(1) })) : card('得票率 vs 席次率', '同一政黨的兩條線：上＝得票率、下＝席次率', vs)),
    h('div', { class: 'grid g-7-5 section' },
      card(CMP() ? '鄉鎮市區得票率變化' : '鄉鎮市區議員得票率', CMP() ? '議員得票率也受各黨提名人數影響，解讀時請留意' : null, h('div', { style: { marginBottom: '10px' } }, mapPicker), mapBox, shareLegend),
      sel ? card('高票前 15 名', null, topChart) : CMP() ? card('各縣市席次變化', '數字為 2026 席次，箭頭為增減', changeTable) : card('各縣市議會組成', null, stackRows(compRows))),
    sel ? null : section('全國高票前 15 名', null, card(null, null, topChart)),
    detail,
  );
  if (sel && town) requestAnimationFrame(() => main.querySelector('.card.hl')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
};

// ------------------------------------------------------------ 鄉鎮市長
views.township = async (params) => {
  const y = PY();
  const township = await L('township');
  if (y === '2026') await annotateReturning('township');
  const t22 = y === '2026' ? await L22('township') : null;
  const prevBy = t22 ? Object.fromEntries(t22.map((r) => [r.county + r.code, r])) : {};
  const geo = await loadGeo();
  const sel = params.get('c') || '';
  const races = sel ? township.filter((r) => r.county === sel) : township;
  const parts = seatParts(races);
  const byCode = Object.fromEntries(township.map((r) => [r.county + r.code, r]));
  const counties = [...new Set(township.map((r) => r.county))];
  const flipOf = (r) => isFlip(prevBy[r.county + r.code], r);
  const mapBox = h('div');
  drawMap(mapBox, geo, {
    label: '鄉鎮市長當選政黨地圖', county: sel || null,
    fill: (code) => { const r = byCode[code]; if (!r || !r.cands.length) return null; return { color: partyColor(winner(r).party), opacity: CMP() ? (flipOf(r) ? 1 : 0.22) : marginOpacity(margin(r)) }; },
    tip: (code, pr) => {
      const r = byCode[code];
      if (!r) return { title: `${countyName(code.slice(0, 5))}${pr.TOWNNAME}`, sub: '直轄市一般區：區長為官派，無此選舉' };
      const t = raceTip(r); const p = prevBy[code];
      if (p && CMP()) t.rows.push({ label: `2022：${winner(p).name}（${partyShort(winner(p).party)}）`, value: pct(winner(p).pct) });
      return t;
    },
    onClick: (code) => byCode[code] && go(areaHref(code.slice(0, 5), code.slice(5), 'township')),
  });
  const uncontested = races.filter((r) => !r.contested).length;
  const byC = groupBy(township, (r) => r.county);
  const comp = counties.map((c) => ({ label: h('a', { href: `#/township?c=${c}`, text: countyName(c) }), total: byC.get(c).length, parts: seatParts(byC.get(c)) }));
  const flips = t22 ? races.filter(flipOf) : [];

  const tbl = table([
    { key: 'county', label: '縣市', render: (r) => countyLink(r.county), sort: (r) => r.county },
    { key: 'name', label: '鄉鎮市區', render: (r) => link(areaHref(r.county, r.code, 'township'), r.name), sort: (r) => r.name },
    { key: 'w', label: '當選人', render: (r) => (winner(r) ? nameTag(winner(r), { prev: y === '2026' }) : '–'), sort: (r) => winner(r)?.party },
    { key: 'pct', label: '得票率', align: 'r', render: (r) => pct(winner(r)?.pct), sort: (r) => winner(r)?.pct || 0 },
    { key: 'm', label: '差距', align: 'r', render: (r) => (r.contested ? margin(r).toFixed(1) : '同額'), sort: (r) => margin(r) },
    CMP() && t22 ? { key: 'p', label: '2022 當選', render: (r) => { const p = prevBy[r.county + r.code]; return p ? h('span', { style: { display: 'inline-flex', gap: '6px', alignItems: 'center' } }, nameTag(winner(p)), flipOf(r) ? h('span', { class: 'tag new', text: '輪替' }) : null) : '–'; }, sort: (r) => (flipOf(r) ? 1 : 0) } : null,
    { key: 't', label: '投票率', align: 'r', render: (r) => pct(r.turnout?.turnout), sort: (r) => r.turnout?.turnout || 0 },
  ].filter(Boolean), races, { pageSize: 30, initialSort: CMP() ? { key: 'p', dir: -1 } : { key: 'm', dir: 1 } });

  // ---- race cards (same structure as the mayor cards)
  const tName = (r) => (sel ? r.name : `${countyName(r.county)}${r.name}`);
  const makeCard = (r) => {
    const old = CMP() ? prevBy[r.county + r.code] : null;
    const href = areaHref(r.county, r.code, 'township');
    return h('div', { class: 'race' },
      h('div', { class: 'race-top' }, h('h3', null, h('a', { href, text: tName(r) })),
        h('span', { style: { display: 'flex', gap: '4px' } }, isFlip(old, r) ? h('span', { class: 'tag new', text: '政黨輪替' }) : null, h('span', { class: 'tag', text: r.contested ? `差距 ${gapText(r)}` : '同額競選' }))),
      raceBars(r.cands, { prev: y === '2026' }),
      h('div', { class: 'race-meta' },
        h('span', { text: old?.cands?.length ? `2022 ${winner(old).name}（${partyShort(winner(old).party)}）` : `投票率 ${pct(r.turnout?.turnout, 1)}` }),
        h('a', { href, text: '看詳情 →' })));
  };
  const cIdx = (r) => META.counties.findIndex((c) => c.code === r.county);
  const tSorts = {
    name: (a, b) => cIdx(a) - cIdx(b) || String(a.code).localeCompare(String(b.code)),
    marginAsc: (a, b) => margin(a) - margin(b),
    marginDesc: (a, b) => margin(b) - margin(a),
    turnout: (a, b) => (b.turnout?.turnout || 0) - (a.turnout?.turnout || 0),
  };
  const tState = { town: '', sort: 'name' };
  const cards = h('div', { class: 'races' });
  const tCount = h('span', { class: 'small muted' });
  const renderCards = () => {
    const rows = races.filter((r) => !tState.town || r.code === tState.town).sort(tSorts[tState.sort]);
    cards.replaceChildren(...rows.map(makeCard));
    tCount.textContent = `顯示 ${rows.length} / ${races.length}`;
  };
  renderCards();
  const townSel = select([{ value: '', label: '全部鄉鎮市區' }, ...(sel ? [...races].sort(tSorts.name).map((r) => ({ value: r.code, label: r.name })) : [])], '', (v) => { tState.town = v; renderCards(); }, '篩選鄉鎮市區');
  townSel.disabled = !sel;
  const tFilters = h('div', { class: 'filters sticky' },
    h('label', { text: '縣市' }),
    select([{ value: '', label: '全國' }, ...counties.map((c) => ({ value: c, label: countyName(c) }))], sel, (v) => go(v ? `#/township?c=${v}` : '#/township'), '選擇縣市'),
    h('label', { text: '鄉鎮市區' }),
    townSel,
    h('label', { text: '排序' }),
    select([{ value: 'name', label: '依地區' }, { value: 'marginAsc', label: '差距小→大' }, { value: 'marginDesc', label: '差距大→小' }, { value: 'turnout', label: '投票率高→低' }], 'name', (v) => { tState.sort = v; renderCards(); }, '排序方式'),
    tCount);

  show(
    pageHead(`${y} 鄉鎮市長・直轄市原住民區長`, sel ? `${countyName(sel)} 鄉鎮市長` : '鄉鎮市長選舉'),
    coverage(['township']),
    h('div', { class: 'kpis' },
      kpi('當選席次', fmt(races.length), null),
      kpi('無黨籍當選', pct(((parts.find((p) => p.party === '無黨籍')?.value || 0) / races.length) * 100), `${parts.find((p) => p.party === '無黨籍')?.value || 0} 席`),
      kpi('同額競選', fmt(uncontested), `占 ${pct((uncontested / races.length) * 100)}`),
      t22 ? kpi('政黨輪替', fmt(flips.length), '與 2022 當選人政黨不同') : kpi('平均投票率', pct(sumTurnout(races).turnout, 2), null)),
    h('div', { class: 'grid g-7-5 section' },
      CMP() ? card('政黨輪替地圖', null, mapBox, flipLegend(partiesIn(parts))) : card('當選政黨地圖', null, mapBox, marginLegend(partiesIn(parts))),
      h('div', { class: 'grid' },
        CMP() ? card('席次 2022 → 2026', null, pairBars(pairRows(sel ? t22.filter((r) => r.county === sel) : t22, races))) : card('席次', null, segBar(parts), h('div', { style: { marginTop: '10px' } }, legend(partiesIn(parts)))),
        card('各縣市組成', null, stackRows(comp)))),
    section('各鄉鎮市結果', null, tFilters, cards, h('div', { style: { marginTop: '16px' } }, tableToggle(h('span'), tbl, '資料表'))),
  );
};

// ------------------------------------------------------------ 代表 & 村里長
async function grassroots(level, params) {
  const y = PY();
  const all = await L(level);
  if (y === '2026') await annotateReturning(level);
  const geo = await loadGeo();
  const sel = params.get('c') || '';
  const q = (params.get('q') || '').trim();
  const races = sel ? all.filter((r) => r.county === sel) : all;
  const parts = seatParts(races);
  const seats = parts.reduce((s, p) => s + p.value, 0);
  const ind = parts.find((p) => p.party === '無黨籍')?.value || 0;
  const uncontested = races.filter((r) => !r.contested).length;
  const noCand = races.filter((r) => r.cands.length === 0).length;
  const won = races.flatMap(winners);
  const returning = y === '2026' ? won.filter((c) => c.won22).length : null;
  const candCount = races.reduce((s, r) => s + r.cands.length, 0);
  const counties = [...new Set(all.map((r) => r.county))].sort();
  const name = level === 'rep' ? '鄉鎮市民代表' : '村里長';

  const cs = CMP() ? await compareSets(level) : null;
  const csel = cs ? { now: sel ? cs.now.filter((r) => r.county === sel) : cs.now, old: sel ? cs.old.filter((r) => r.county === sel) : cs.old } : null;

  const byTown = groupBy(all, (r) => r.county + r.code);
  const byTown22 = cs ? groupBy(cs.old, (r) => r.county + r.code) : null;
  const seatShare = (rs, p) => { const w = (rs || []).flatMap(winners); return w.length ? (w.filter((c) => c.party === p).length / w.length) * 100 : null; };
  const mapBox = h('div');
  const mp = params.get('p') || '無黨籍';
  const draw = (p) => drawMap(mapBox, geo, {
    label: `${partyShort(p)}${name}席次占比地圖`, county: sel || null,
    fill: (code) => {
      if (CMP()) { if (cs.towns && !cs.towns.has(code)) return null; const a = seatShare(byTown22.get(code), p), b = seatShare(byTown.get(code), p); return a == null || b == null ? null : swingFill(b - a, partyColor(p)); }
      const s = seatShare(byTown.get(code), p); return s == null ? null : { color: partyColor(p), opacity: Math.max(0.05, s / 100) };
    },
    tip: (code, pr) => {
      const rs = byTown.get(code), nm = `${countyName(code.slice(0, 5))}${pr.TOWNNAME}`;
      if (!rs) return { title: nm, sub: y === '2026' && !coverageOf(level).complete ? '資料尚未取得或無此選舉' : '無此選舉' };
      const t = foldParties(partyTotals(rs)).filter((x) => x.seats);
      const n = t.reduce((s, x) => s + x.seats, 0);
      const old = byTown22?.get(code);
      return { title: nm, sub: `${n} 席`, rows: t.map((x) => ({ color: partyColor(x.party), label: partyShort(x.party), value: `${x.seats}（${pct((x.seats / n) * 100, 0)}）${old ? `　2022：${old.flatMap(winners).filter((c) => c.party === x.party).length}` : ''}` })) };
    },
    onClick: (code) => go(areaHref(code.slice(0, 5), code.slice(5), level)),
  });
  draw(mp);

  const byC = groupBy(all, (r) => r.county);
  const comp = counties.map((c) => { const p = seatParts(byC.get(c)); return { label: h('a', { href: `#/${level}?c=${c}`, text: countyName(c) }), total: p.reduce((s, x) => s + x.value, 0), parts: p }; });
  const perf = foldParties(partyTotals(races)).filter((t) => t.cands >= 3);

  const rows = races.flatMap((r) => r.cands.map((c) => ({ r, c })));
  const filt = (s) => (s ? rows.filter((x) => x.c.name.includes(s) || raceTitle(x.r).includes(s)) : rows);
  const tbl = table([
    { key: 'area', label: level === 'rep' ? '選舉區' : '村里', render: (x) => link(areaHref(x.r.county, x.r.code, level), raceTitle(x.r)), sort: (x) => raceTitle(x.r) },
    ...raceCols(),
    { key: 'st', label: '競爭', render: (x) => h('span', { class: 'tag', text: x.r.contested ? `${x.r.cands.length} 搶 ${x.r.seats}` : '同額' }), sort: (x) => x.r.cands.length / x.r.seats },
  ], filt(q), { pageSize: 30 });
  const search = h('input', { class: 'input', type: 'search', placeholder: '搜尋姓名或地名', value: q, 'aria-label': '搜尋' });
  if (level === 'rep') search.addEventListener('input', () => tbl.update(filt(search.value.trim())));

  const topBar = h('div', { class: 'filters sticky' }, h('label', { text: '縣市' }), select([{ value: '', label: '全國' }, ...counties.map((c) => ({ value: c, label: countyName(c) }))], sel, (v) => go(v ? `#/${level}?c=${v}` : `#/${level}`), '選擇縣市'));
  let listSection = section('候選人查詢', null, h('div', { class: 'filters' }, search), h('div', { class: 'card flush' }, tbl));
  if (level === 'village') {
    const list = villageCards({ where: sel ? 'town' : 'county', prev: y === '2026' });
    const st = { town: '', v: '', q };
    const apply = () => {
      list.set(races.filter((r) => (!st.town || r.code === st.town) && (!st.v || r.v === st.v)
        && (!st.q || raceTitle(r).includes(st.q) || r.cands.some((c) => c.name.includes(st.q)))));
    };
    const jump = () => { apply(); listSection.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
    const villageSel = h('select', { class: 'select', 'aria-label': '選擇村里' });
    const fillVillages = () => {
      const opts = st.town ? races.filter((r) => r.code === st.town).sort((a, b) => a.v.localeCompare(b.v)) : [];
      villageSel.replaceChildren(h('option', { value: '', text: '全部村里' }), ...opts.map((r) => h('option', { value: r.v, text: r.name })));
      villageSel.disabled = !st.town;
    };
    villageSel.addEventListener('change', () => { st.v = villageSel.value; jump(); });
    const towns = sel ? [...new Map(races.map((r) => [r.code, r.dname]))].sort((a, b) => a[0].localeCompare(b[0])) : [];
    const townSel = select([{ value: '', label: '全部鄉鎮市區' }, ...towns.map(([k, n]) => ({ value: k, label: n }))], '', (v) => { st.town = v; st.v = ''; fillVillages(); jump(); }, '選擇鄉鎮市區');
    townSel.disabled = !sel;
    fillVillages();
    topBar.append(h('label', { text: '鄉鎮市區' }), townSel, h('label', { text: '村里' }), villageSel);
    search.addEventListener('input', () => { st.q = search.value.trim(); apply(); });
    apply();
    listSection = section('各村里結果', null, h('div', { class: 'filters' }, search), list.node);
    listSection.classList.add('anchor-target');
  }

  show(
    pageHead(`${y} ${level === 'rep' ? '鄉鎮市民代表・原住民區民代表' : '村里長'}`, sel ? `${countyName(sel)} ${name}` : `${name}選舉`),
    coverage([level], { compare: CMP() }),
    topBar,
    h('div', { class: 'kpis' },
      kpi('當選席次', fmt(seats), `${fmt(races.length)} 個選區`),
      kpi('無黨籍占比', pct((ind / seats) * 100), `${fmt(ind)} 席`),
      kpi('同額競選選區', pct((uncontested / races.length) * 100), `${fmt(uncontested)} 區${noCand ? `；${noCand} 區無人登記` : ''}`),
      returning != null ? kpi('連任比例', pct((returning / seats) * 100), `新科 ${fmt(seats - returning)} 位`) : kpi('每席平均參選人數', (candCount / seats).toFixed(2), `${fmt(candCount)} 人參選`)),
    h('div', { class: 'grid g-7-5 section' },
      card(CMP() ? '席次占比變化地圖' : '席次占比地圖', null, h('div', { style: { marginBottom: '10px' } }, segButtons(['無黨籍', '中國國民黨', '民主進步黨'].map((p) => ({ value: p, label: partyShort(p) })), mp, draw)), mapBox, CMP() ? swingLegend('var(--ink-2)', '所選政黨席次占比') : null),
      h('div', { class: 'grid' },
        CMP() ? card('席次 2022 → 2026', cs.towns ? `比較範圍：資料完整的 ${cs.towns.size} 個鄉鎮市區` : null, pairBars(pairRows(csel.old, csel.now))) : card('席次', null, segBar(parts), h('div', { style: { marginTop: '10px' } }, legend(partiesIn(parts)))),
        card('政黨提名當選率', '當選席次 ÷ 參選人數', hbars(perf.map((t) => ({ label: partyLink(t.party), value: (t.seats / t.cands) * 100, color: partyColor(t.party), valueText: `${pct((t.seats / t.cands) * 100, 0)}（${t.seats}/${t.cands}）` })), { max: 100 })),
        sel ? null : card('各縣市組成', null, stackRows(comp, { scale: 'rel' })))),
    listSection,
  );
}
views.rep = (p) => grassroots('rep', p);
views.village = (p) => grassroots('village', p);

// ------------------------------------------------------------ 政黨
views.party = async (params, arg) => {
  const y = PY();
  const data = await loadAll(y);
  const all = Object.fromEntries(LEVELS.map((l, i) => [l.key, data[i]]));
  if (!arg) {
    const tot = {};
    for (const l of LEVELS) for (const t of partyTotals(all[l.key])) {
      const x = (tot[t.party] = tot[t.party] || { party: t.party, seats: 0, cands: 0, by: {} });
      x.seats += t.seats; x.cands += t.cands; x.by[l.key] = t.seats;
    }
    let tot22 = null;
    if (CMP()) {
      tot22 = {};
      const sets = await Promise.all(LEVELS.map((l) => compareSets(l.key)));
      sets.forEach((s) => { for (const t of partyTotals(s.old)) tot22[t.party] = (tot22[t.party] || 0) + t.seats; });
    }
    const list = Object.values(tot).filter((t) => t.party && t.party !== '無黨籍').sort((a, b) => b.seats - a.seats || b.cands - a.cands);
    const big = list.filter((t) => t.seats > 0), small = list.filter((t) => t.seats === 0);
    const grid = h('div', { class: 'party-grid' }, ...big.map((t) =>
      h('a', { class: 'card party-card', href: `#/party/${encodeURIComponent(t.party)}` },
        h('div', { class: 'top' }, h('i', { style: { background: partyColor(t.party) } }), h('h3', { text: t.party })),
        h('div', { style: { display: 'flex', alignItems: 'baseline', gap: '6px', flexWrap: 'wrap' } }, h('span', { class: 'stat-value', text: fmt(t.seats) }), h('span', { class: 'muted small', text: `席 / ${fmt(t.cands)} 人參選` }), tot22 ? delta(t.seats - (tot22[t.party] || 0)) : null),
        h('div', { class: 'small ink2', text: LEVELS.filter((l) => t.by[l.key]).map((l) => `${l.name} ${t.by[l.key]}`).join(' · ') }),
        h('div', { class: 'card-cue', text: '看詳情 →' }))));
    show(
      pageHead(`${y} 政黨分析`, '各政黨表現'),
      coverage(LEVELS.map((l) => l.key), { compare: CMP() }),
      grid,
      small.length ? section('未獲席次的政黨', `${small.length} 個政黨`, card(null, null, h('div', { class: 'legend' }, small.map((t) => h('a', { href: `#/party/${encodeURIComponent(t.party)}`, class: 'tag', text: `${t.party}（${t.cands} 人）` }))))) : null,
    );
    return;
  }
  const party = decodeURIComponent(arg);
  const geo = await loadGeo();
  const sets = y === '2026' ? await Promise.all(LEVELS.map((l) => (CMP() ? compareSets(l.key) : L22(l.key).then((old) => ({ old }))))) : null;
  const per = LEVELS.map((l, i) => {
    const t = partyTotals(all[l.key]).find((x) => x.party === party) || { seats: 0, cands: 0, votes: 0 };
    const totalSeats = all[l.key].reduce((s, r) => s + winners(r).length, 0);
    const t22 = sets ? partyTotals(sets[i].old).find((x) => x.party === party) || { seats: 0, cands: 0 } : null;
    return { l, ...t, totalSeats, t22 };
  });
  const seats = per.reduce((s, x) => s + x.seats, 0), cands = per.reduce((s, x) => s + x.cands, 0);

  const c22 = y === '2026' ? await L22('council') : null;
  const m22 = y === '2026' ? await L22('mayor') : null;
  const byC = groupBy(all.council, (r) => r.county), byC22 = c22 ? groupBy(c22, (r) => r.county) : null;
  const stat = (rs) => { const t = partyTotals(rs || []); const me = t.find((x) => x.party === party) || { seats: 0, votes: 0, cands: 0 }; const sa = t.reduce((s, x) => s + x.seats, 0), va = t.reduce((s, x) => s + x.votes, 0); return { seats: me.seats, cands: me.cands, seatsAll: sa, vshare: va ? (me.votes / va) * 100 : 0 }; };
  const cRows = META.counties.map((c) => ({ c, ...stat(byC.get(c.code)), old: byC22 ? stat(byC22.get(c.code)) : null })).sort((a, b) => b.vshare - a.vshare);
  const mRows = all.mayor.map((r) => ({ r, c: r.cands.find((c) => c.party === party) })).filter((x) => x.c);

  const tvs = { mayor: townPartyVotes(all.mayor), council: townPartyVotes(all.council) };
  const tvs22 = m22 ? { mayor: townPartyVotes(m22), council: townPartyVotes(c22) } : null;
  const mapBox = h('div');
  const shareAt = (which, code) => shareIn(tvs[which].get(code), party);
  const maxShare = { mayor: 1, council: 1 };
  for (const w of ['mayor', 'council']) tvs[w].forEach((m) => { const s = shareIn(m, party); if (s > maxShare[w]) maxShare[w] = s; });
  const drawP = (which) => drawMap(mapBox, geo, {
    label: `${party} ${levelName[which]}得票率地圖`,
    fill: (code) => {
      const s = shareAt(which, code);
      if (CMP()) { const a = shareIn(tvs22[which].get(code), party); return s == null || a == null ? null : swingFill(s - a, partyColor(party)); }
      if (s == null) return null;
      return s === 0 ? { color: 'var(--surface-3)' } : { color: partyColor(party), opacity: Math.max(0.05, s / Math.min(100, maxShare[which])) };
    },
    tip: (code, pr) => {
      const rows = [{ color: partyColor(party), label: `${levelName[which]}得票率`, value: pct(shareAt(which, code)) }];
      if (tvs22) rows.push({ label: '2022', value: pct(shareIn(tvs22[which].get(code), party)) });
      return { title: `${countyName(code.slice(0, 5))}${pr.TOWNNAME}`, rows };
    },
    onClick: (code) => go(areaHref(code.slice(0, 5), code.slice(5), which)),
  });
  const hasMayor = [...tvs.mayor.values()].some((m) => m.get(party));
  drawP(hasMayor ? 'mayor' : 'council');

  const levelPairs = CMP()
    ? pairBars(per.filter((x) => x.cands || x.t22?.seats).map((x) => ({ party, a: x.t22?.seats || 0, b: x.seats, label: x.l.name })))
    : hbars(per.filter((x) => x.cands).map((x) => ({ label: x.l.name, value: (x.seats / x.cands) * 100, color: partyColor(party), valueText: `${pct((x.seats / x.cands) * 100, 0)}（${x.seats}/${x.cands}）` })), { max: 100 });
  if (CMP()) levelPairs.querySelectorAll('.pb-lab').forEach((el, i) => { el.textContent = per.filter((x) => x.cands || x.t22?.seats)[i].l.name; });

  show(
    h('div', { class: 'page-head' }, h('div', { class: 'party-hero' }, h('div', { class: 'party-swatch', style: { background: partyColor(party) } }), h('div', null, h('p', { class: 'eyebrow', text: `${y} 政黨分析` }), h('h1', { text: party }), h('p', { class: 'lede', text: `五類選舉共 ${fmt(cands)} 人參選、${fmt(seats)} 人當選（當選率 ${pct((seats / Math.max(cands, 1)) * 100)}）` }))), h('div', { class: 'hub-sel' }, modeNote())),
    coverage(LEVELS.map((l) => l.key), { compare: CMP() }),
    h('div', { class: 'kpis' }, ...per.map((x) => kpi(x.l.name, `${fmt(x.seats)} 席`, x.t22 ? `2022：${x.t22.seats} 席` : x.cands ? `${x.cands} 人參選 · 占 ${pct((x.seats / x.totalSeats) * 100)}` : '未提名', x.t22 ? delta(x.seats - x.t22.seats) : null))),
    h('div', { class: 'grid g-7-5 section' },
      card(CMP() ? '鄉鎮市區得票率變化' : '鄉鎮市區得票率', CMP() ? '與 2022 相比' : '深淺＝得票率（相對該黨最高值）', h('div', { style: { marginBottom: '10px' } }, segButtons([hasMayor ? { value: 'mayor', label: '縣市長' } : null, { value: 'council', label: '議員' }].filter(Boolean), hasMayor ? 'mayor' : 'council', drawP)), mapBox, CMP() ? swingLegend(partyColor(party), partyShort(party)) : null),
      h('div', { class: 'grid' },
        card(CMP() ? '各層級席次 2022 → 2026' : '各層級當選率', CMP() ? null : '當選 ÷ 參選', levelPairs),
        mRows.length ? card('縣市長參選結果', null, table([
          { key: 'c', label: '縣市', render: (x) => countyLink(x.r.county) },
          { key: 'n', label: '候選人', render: (x) => nameTag(x.c, { party: false }) },
          { key: 'p', label: '得票率', align: 'r', sort: (x) => x.c.pct, render: (x) => pct(x.c.pct, 2) },
        ], mRows, { initialSort: { key: 'p', dir: -1 } })) : null)),
    section('各縣市議員選舉', null, h('div', { class: 'card flush' }, table([
      { key: 'c', label: '縣市', render: (x) => link(`#/council?c=${x.c.code}`, x.c.name) },
      { key: 's', label: '席次', align: 'r', sort: (x) => x.seats, render: (x) => h('span', null, `${x.seats} / ${x.seatsAll}`, x.old ? h('span', null, ' ', delta(x.seats - x.old.seats)) : null) },
      { key: 'n', label: '提名', align: 'r', sort: (x) => x.cands, render: (x) => x.cands },
      { key: 'v', label: '得票率', align: 'r', sort: (x) => x.vshare, render: (x) => h('span', null, h('span', { class: 'inline-bar', style: { width: `${x.vshare * 1.2}px`, background: partyColor(party) } }), pct(x.vshare)) },
      c22 ? { key: 'vd', label: '與 2022 相比', align: 'r', sort: (x) => x.vshare - x.old.vshare, render: (x) => delta(x.vshare - x.old.vshare, { d: 1 }) } : null,
    ].filter(Boolean), cRows, { initialSort: { key: 'v', dir: -1 }, pin: true }))),
  );
};

// ------------------------------------------------------------ 縣市 (+ 行政區 hub)
views.county = async (params, arg) => {
  const y = PY();
  const data = await loadAll(y);
  const all = Object.fromEntries(LEVELS.map((l, i) => [l.key, data[i]]));
  if (!arg) {
    const m22 = y === '2026' ? await L22('mayor') : null;
    const makeCard = (c) => {
      const m = all.mayor.find((r) => r.county === c.code), w = winner(m);
      const old = m22?.find((r) => r.county === c.code);
      const cp = seatParts(all.council.filter((r) => r.county === c.code));
      return h('a', { class: 'race', href: areaHref(c.code) },
        h('div', { class: 'race-top' }, h('h3', { text: c.name }), h('span', { class: 'tag', text: { CM: '直轄市', CO: '縣', CI: '市' }[c.kind] })),
        h('div', { class: 'race-win' }, h('span', { class: 'small muted', text: '首長' }), nameTag(w), CMP() && isFlip(old, m) ? h('span', { class: 'tag new', text: '輪替' }) : null),
        h('div', { class: 'small muted', style: { marginBottom: '4px' }, text: `議會 ${cp.reduce((s, p) => s + p.value, 0)} 席` }),
        segBar(cp, { thin: true }),
        h('div', { class: 'card-cue', text: '看詳情 →' }));
    };
    const info = META.counties.map((c) => {
      const m = all.mayor.find((r) => r.county === c.code);
      return { c, party: winner(m).party, seats: all.council.filter((r) => r.county === c.code).reduce((s, r) => s + (r.seats || 0), 0) };
    });
    const idx = (c) => META.counties.findIndex((x) => x.code === c.code);
    const cSorts = {
      name: (a, b) => idx(a.c) - idx(b.c),
      party: (a, b) => partyOrder(a.party, b.party) || idx(a.c) - idx(b.c),
      seats: (a, b) => b.seats - a.seats || idx(a.c) - idx(b.c),
    };
    const cState = { party: '', sort: 'name' };
    const grid = h('div', { class: 'races' });
    const cCount = h('span', { class: 'small muted' });
    const renderGrid = () => {
      const rows = info.filter((x) => !cState.party || x.party === cState.party).sort(cSorts[cState.sort]);
      grid.replaceChildren(...rows.map((x) => makeCard(x.c)));
      cCount.textContent = `顯示 ${rows.length} / ${info.length} 縣市`;
    };
    renderGrid();
    const winParties = [...new Set(info.map((x) => x.party))].sort(partyOrder);
    const cFilters = h('div', { class: 'filters' },
      h('label', { text: '首長政黨' }),
      select([{ value: '', label: '全部政黨' }, ...winParties.map((p) => ({ value: p, label: partyShort(p) }))], '', (v) => { cState.party = v; renderGrid(); }, '篩選首長政黨'),
      h('label', { text: '排序' }),
      select([{ value: 'name', label: '依縣市' }, { value: 'party', label: '首長政黨' }, { value: 'seats', label: '議會席次多→少' }], 'name', (v) => { cState.sort = v; renderGrid(); }, '排序方式'),
      cCount);
    cFilters.classList.add('sticky');
    show(pageHead(`${y} 縣市`, '22 縣市一覽'), cFilters, grid);
    return;
  }
  const code = arg;
  if (y === '2026') await Promise.all(LEVELS.map((l) => annotateReturning(l.key)));
  const geo = await loadGeo();
  const m = all.mayor.find((r) => r.county === code);
  if (!m) { show(h('div', { class: 'empty', text: '找不到此縣市' })); return; }
  const inC = (rs) => rs.filter((r) => r.county === code);
  const council = inC(all.council), township = inC(all.township), rep = inC(all.rep), village = inC(all.village);
  const have = { mayor: [m], council, township, rep, village };
  const tabs = LEVELS.filter((l) => have[l.key].length);
  const tab = tabs.some((l) => l.key === params.get('v')) ? params.get('v') : 'mayor';
  const townMap = META.districts[code] || {};
  const town = townMap[params.get('t')] ? params.get('t') : '';
  const tname = town ? districtName(code, town) : '';
  const prevTag = y === '2026';
  const none = (what) => card(null, null, h('p', { class: 'empty', text: `${tname || countyName(code)}沒有${what}選舉` }));
  const seatCard = (rs, title) => card(title, null, seatBars(seatParts(rs)));

  const body = [];
  if (tab === 'mayor') {
    const m22 = y === '2026' ? inC(await L22('mayor'))[0] : null;
    const dmap = Object.fromEntries((m.districts || []).map((d) => [code + d.code, { d, ...districtLeader(m, d) }]));
    /** the mayor race as counted inside one district */
    const inDistrict = (x) => {
      const cands = x.ranked.map((z) => ({ ...z.c, votes: z.v, pct: x.tot ? (z.v / x.tot) * 100 : 0 }));
      return { cands };
    };
    const mapBox = h('div');
    drawMap(mapBox, geo, {
      label: `${m.name}長選舉各區領先者`, county: code, selected: town ? code + town : null,
      fill: (c) => { const x = dmap[c]; return x?.lead ? { color: partyColor(x.lead.c.party), opacity: marginOpacity(x.margin) } : null; },
      tip: (c, pr) => {
        const x = dmap[c];
        if (!x) return { title: pr.TOWNNAME };
        return { title: x.d.name, sub: `投票率 ${pct(x.d.turnout?.turnout, 2)} · 差距 ${gapText(inDistrict(x))}`, rows: x.ranked.slice(0, 3).map((z) => ({ color: partyColor(z.c.party), label: `${z.c.name}（${partyShort(z.c.party)}）`, value: `${pct((z.v / x.tot) * 100)}・${fmt(z.v)}` })) };
      },
      onClick: (c) => go(areaHref(code, c.slice(5) === town ? '' : c.slice(5), 'mayor')),
    });
    const mapCard = card('各區領先者', null, mapBox, marginLegend([...new Set(Object.values(dmap).map((x) => x.lead?.c.party).filter(Boolean))]));
    const picked = town ? dmap[code + town] : null;
    const turnout = picked ? picked.d.turnout : m.turnout;
    const race = picked ? inDistrict(picked) : m;
    const old22 = !town && m22?.turnout ? m22.turnout.turnout : null;
    body.push(
      h('div', { class: 'kpis' },
        kpi('選舉人數', fmt(turnout?.electors), null),
        kpi('投票率', pct(turnout?.turnout, 2), old22 != null ? `2022：${pct(old22, 2)}` : `投票數 ${fmt(turnout?.ballots)}`, old22 != null ? delta(turnout.turnout - old22, { d: 2 }) : null),
        kpi('領先差距', race.cands[1] ? `${fmt(race.cands[0].votes - race.cands[1].votes)} 票` : '同額', race.cands[1] ? `${margin(race).toFixed(2)}%` : null),
        CMP() && m22 ? kpi('2022 首長', winner(m22).name, `${partyShort(winner(m22).party)} ${pct(winner(m22).pct)}`) : kpi('無效票', fmt(turnout?.invalid), turnout?.ballots ? pct((turnout.invalid / turnout.ballots) * 100, 2) : null)),
      h('div', { class: 'grid g-5-7 section' },
        card(town ? `${tname}　${m.name}長得票` : `${m.name}長　全${META.countyByCode[code].kind === 'CO' ? '縣' : '市'}得票`, null,
          raceBars(race.cands, { prev: prevTag && !town })),
        mapCard));
    if (!town && Object.keys(dmap).length) {
      const list = Object.values(dmap);
      const gapOf = (x) => x.margin;
      const sorts = {
        area: (a, b) => a.d.code.localeCompare(b.d.code),
        gapAsc: (a, b) => gapOf(a) - gapOf(b),
        gapDesc: (a, b) => gapOf(b) - gapOf(a),
        turnout: (a, b) => (b.d.turnout?.turnout || 0) - (a.d.turnout?.turnout || 0),
      };
      const grid = h('div', { class: 'races' });
      const draw = (k) => grid.replaceChildren(...[...list].sort(sorts[k]).map((x) => {
        const r = inDistrict(x);
        return h('div', { class: 'race' },
          h('div', { class: 'race-top' }, h('h3', null, h('a', { href: areaHref(code, x.d.code, 'mayor'), text: x.d.name })), h('span', { class: 'tag', text: `差距 ${gapText(r)}` })),
          raceBars(r.cands),
          h('div', { class: 'race-meta' }, h('span', { text: `投票率 ${pct(x.d.turnout?.turnout, 1)}` })));
      }));
      draw('area');
      const distTbl = table([
        { key: 'n', label: '行政區', render: (x) => link(areaHref(code, x.d.code, 'mayor'), x.d.name), sort: (x) => x.d.name },
        ...candsByNo(m).filter((c) => c.pct >= 2).map((c) => {
          const i = candsByNo(m).indexOf(c);
          return { key: `c${i}`, label: c.name, align: 'r', sort: (x) => x.d.votes[i] / x.tot, render: (x) => `${fmt(x.d.votes[i])}（${pct((x.d.votes[i] / x.tot) * 100)}）` };
        }),
        { key: 't', label: '投票率', align: 'r', sort: (x) => x.d.turnout?.turnout || 0, render: (x) => pct(x.d.turnout?.turnout) },
      ], list, { pin: true });
      body.push(section('各區得票比較', '圈選章＝全縣市當選人',
        h('div', { class: 'filters' }, h('label', { text: '排序' }), select([{ value: 'area', label: '依地區' }, { value: 'gapAsc', label: '差距小→大' }, { value: 'gapDesc', label: '差距大→小' }, { value: 'turnout', label: '投票率高→低' }], 'area', draw, '各區排序方式')),
        grid, h('div', { style: { marginTop: '16px' } }, tableToggle(h('span'), distTbl, '各區得票表'))));
    }
  }

  if (tab === 'council') {
    const rs = town ? council.filter((r) => (r.districts || []).some((d) => d.code === town)) : council;
    const council22 = y === '2026' ? inC(await L22('council')) : null;
    if (!town) body.push(CMP() ? card('議會席次 2022 → 2026', null, pairBars(pairRows(council22, council))) : seatCard(council, '議會席次'));
    body.push(rs.length ? h('div', { class: 'grid g-2 section' }, rs.map((r) => card(distTitle(r.label, r), `應選 ${r.seats} 席${r.women ? `（婦女保障 ${r.women}）` : ''} · ${r.cands.length} 人參選`,
      winnerList(r.cands, { prev: prevTag }), gap(10),
      tableToggle(h('span'), table(raceCols(), r.cands.map((c) => ({ c, r }))), '全部候選人')))) : none('議員'));
  }

  if (tab === 'township') {
    const rs = town ? township.filter((r) => r.code === town) : township;
    if (!town) body.push(seatCard(township, '當選人政黨'));
    body.push(rs.length ? h('div', { class: 'races section' }, rs.map((r) => h('div', { class: 'race' },
      h('div', { class: 'race-top' }, h('h3', null, h('a', { href: areaHref(code, r.code, 'township'), text: r.name })), h('span', { class: 'tag', text: r.contested ? `差距 ${gapText(r)}` : '同額競選' })),
      raceBars(r.cands, { prev: prevTag }),
      h('div', { class: 'race-meta' }, h('span', { text: `投票率 ${pct(r.turnout?.turnout, 1)}` }))))) : none('鄉鎮市長'));
  }

  if (tab === 'rep') {
    const rs = town ? rep.filter((r) => r.code === town) : rep;
    if (rs.length) body.push(seatCard(rs, '當選席次'), h('div', { class: 'grid g-2 section' }, rs.map((r) => card(
      `${r.dname}${r.label && r.label.startsWith('第') ? ` ${r.label}` : ''}`, `應選 ${r.seats} 席 · ${r.cands.length} 人參選`,
      winnerList(r.cands, { prev: prevTag }), gap(10),
      tableToggle(h('span'), table(raceCols(), r.cands.map((c) => ({ c, r }))), '全部候選人')))));
    else body.push(none('鄉鎮市民代表'));
  }

  let villageSel = null;
  if (tab === 'village') {
    const inTown = town ? village.filter((r) => r.code === town) : village;
    const picked = town ? inTown.find((r) => r.v === params.get('n')) : null;
    const rs = picked ? [picked] : inTown;
    villageSel = select([{ value: '', label: '全部村里' }, ...(town ? [...inTown].sort((a, b) => a.v.localeCompare(b.v)).map((r) => ({ value: r.v, label: r.name })) : [])], picked ? picked.v : '', (v) => go(areaHref(code, town, 'village', v)), '選擇村里');
    villageSel.disabled = !town;
    if (rs.length) {
      const list = villageCards({ where: town ? 'name' : 'town', prev: prevTag });
      list.set(rs);
      const vTbl = table([
        { key: 'v', label: '村里', render: (r) => (town ? r.name : `${r.dname} ${r.name}`), sort: (r) => r.code + r.v, defaultDir: 1 },
        { key: 'w', label: '當選人', render: (r) => (winners(r).length ? nameTag(winner(r), { prev: prevTag }) : r.cands.some((c) => c.mark === '同票抽籤') ? h('span', { class: 'tag', text: '同票待抽籤' }) : '無人登記'), sort: (r) => winners(r)[0]?.party || '' },
        { key: 'vt', label: '得票', align: 'r', render: (r) => (winners(r).length ? fmt(winner(r).votes) : '–'), sort: (r) => winners(r)[0]?.votes || 0 },
        { key: 'p', label: '得票率', align: 'r', render: (r) => (!winners(r).length ? '–' : r.contested ? pct(winner(r).pct) : '同額'), sort: (r) => winners(r)[0]?.pct || 0 },
      ], rs, { initialSort: { key: 'v', dir: 1 }, pageSize: 50, pin: true });
      if (!picked) body.push(seatCard(inTown, '當選人政黨'));
      body.push(h('div', { class: 'section' }, list.node), picked ? null : h('div', { class: 'section' }, tableToggle(h('span'), h('div', { class: 'card flush' }, vTbl), '資料表')));
    } else body.push(none('村里長'));
  }

  const townOpts = Object.entries(townMap).sort().map(([k, v]) => ({ value: k, label: v }));
  const tabBar = segButtons(tabs.map((l) => ({ value: l.key, label: l.name })), tab, (v) => go(areaHref(code, town, v)));
  tabBar.setAttribute('aria-label', '選舉類型');
  show(
    pageHead(`${y} ${{ CM: '直轄市', CO: '縣', CI: '市' }[META.countyByCode[code].kind]}`, m.name),
    h('div', { class: 'filters sticky countybar' },
      select(META.counties.map((c) => ({ value: c.code, label: c.name })), code, (v) => go(areaHref(v, '', tab)), '切換縣市'),
      select([{ value: '', label: '全部鄉鎮市區' }, ...townOpts], town, (v) => go(areaHref(code, v, tab)), '選擇鄉鎮市區'),
      villageSel,
      tabBar),
    coverage(['council', 'township', 'rep', 'village']),
    body,
  );
  // keep the active tab visible when the tab strip scrolls on small screens
  requestAnimationFrame(() => {
    const on = tabBar.querySelector('[aria-pressed="true"]');
    if (on) tabBar.scrollLeft = on.offsetLeft - tabBar.offsetLeft - (tabBar.clientWidth - on.offsetWidth) / 2;
  });
};

// ------------------------------------------------------------ 搜尋 (both years)
views.search = async (params) => {
  const q = (params.get('q') || '').trim();
  document.getElementById('searchInput').value = q;
  const hits = [];
  if (q) for (const yy of ['2026', '2022']) {
    const data = await loadAll(yy);
    LEVELS.forEach((l, i) => data[i].forEach((r) => r.cands.forEach((c) => { if (c.name.includes(q)) hits.push({ yy, l, r, c }); })));
  }
  hits.sort((a, b) => b.yy.localeCompare(a.yy) || LEVELS.indexOf(a.l) - LEVELS.indexOf(b.l) || b.c.votes - a.c.votes);
  show(
    pageHead('候選人搜尋', q ? `「${q}」的搜尋結果` : '搜尋候選人', q ? `共 ${hits.length} 筆（含 2026 與 2022）` : '在右上角輸入候選人姓名'),
    q ? h('div', { class: 'card flush' }, table([
      { key: 'y', label: '年份', render: (x) => x.yy, sort: (x) => x.yy },
      { key: 'l', label: '選舉', render: (x) => h('span', { class: 'tag', text: x.l.name }), sort: (x) => LEVELS.indexOf(x.l), defaultDir: 1 },
      { key: 'r', label: '選區', render: (x) => link(areaHref(x.r.county, x.r.code, x.r.level, x.r.v), raceTitle(x.r)), sort: (x) => raceTitle(x.r) },
      { key: 'name', label: '候選人', render: (x) => nameTag(x.c), sort: (x) => x.c.name },
      { key: 'votes', label: '得票數', align: 'r', render: (x) => fmt(x.c.votes), sort: (x) => x.c.votes },
      { key: 'pct', label: '得票率', align: 'r', render: (x) => pct(x.c.pct, 2), sort: (x) => x.c.pct },
    ], hits, { pageSize: 50 })) : null,
  );
};

// ------------------------------------------------------------ 公投 (own module)
views.referendum = () => renderReferendum(main);

// ============================================================ router
async function route() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [path, query] = raw.split('?');
  const [name, arg] = path.split('/');
  const params = new URLSearchParams(query || '');
  if (['2026', '2022', 'cmp'].includes(params.get('yr'))) setYear(params.get('yr'), false);
  const view = views[name] ? name : '';
  setActiveNav(view);
  if (view !== 'search') document.getElementById('searchInput').value = '';
  main.style.opacity = '0.55';
  try {
    await views[view](params, arg);
    document.title = `${main.querySelector('h1')?.textContent || '總覽'} · 地方選舉開票分析`;
  } catch (e) {
    console.error(e);
    show(h('div', { class: 'empty', text: `載入失敗：${e.message}` }));
  }
  main.style.opacity = '';
  if (!(view === 'council' && params.get('t'))) window.scrollTo(0, 0);
}

function setYear(y, rerender = true) {
  YEAR = y;
  try { localStorage.setItem('year', y); } catch (e) { /* private mode */ }
  document.querySelectorAll('#yearSwitch button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.year === y)));
  if (rerender) route();
}

/** keep sticky filter rows just below the header; on phones the search row hides while scrolled */
function watchHeader() {
  const bar = document.querySelector('.topbar');
  const tools = bar.querySelector('.topbar-tools');
  const phone = window.matchMedia('(max-width: 720px)');
  const apply = () => document.documentElement.style.setProperty('--stick', `${bar.offsetHeight}px`);
  const onScroll = () => {
    const y = window.scrollY, compact = bar.classList.contains('compact');
    // two thresholds so it can't flicker; never hide while the user is typing in it
    if (!compact && phone.matches && y > 140 && !tools.contains(document.activeElement)) {
      document.documentElement.style.setProperty('--tuck', `${tools.offsetHeight + 8}px`);
      bar.classList.add('compact');
    } else if (compact && (y < 60 || !phone.matches)) bar.classList.remove('compact');
  };
  new ResizeObserver(apply).observe(bar);
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll);
  apply();
}

async function boot() {
  watchHeader();
  watchNavScroll();
  await loadMeta();
  document.getElementById('dataTime').textContent = ` 資料時間：${META.dataTime}。`;
  document.getElementById('searchForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = document.getElementById('searchInput').value.trim();
    if (q) go(`#/search?q=${encodeURIComponent(q)}`);
  });
  document.getElementById('themeBtn').addEventListener('click', () => {
    const root = document.documentElement;
    const dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    root.dataset.theme = dark ? 'light' : 'dark';
    try { localStorage.setItem('theme', root.dataset.theme); } catch (e) { /* private mode */ }
  });
  document.querySelectorAll('#yearSwitch button').forEach((b) => b.addEventListener('click', () => setYear(b.dataset.year)));
  setYear(YEAR, false);
  window.addEventListener('hashchange', route);
  route();
}
boot();
